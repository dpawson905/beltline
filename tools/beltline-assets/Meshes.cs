using System.IO.Compression;
using System.Numerics;
using System.Text;
using System.Text.RegularExpressions;
using CUE4Parse.UE4.Assets.Exports;
using CUE4Parse.UE4.Assets.Exports.SkeletalMesh;
using CUE4Parse.UE4.Assets.Exports.StaticMesh;
using CUE4Parse.UE4.Objects.Core.Math;
using CUE4Parse.UE4.Objects.Meshes;
using CUE4Parse.UE4.Objects.RenderCore;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

record Surface(string name, string kind, string? color = null, string? mask = null, string? normal = null, string? tint = null, string? ao = null);
record Batch(int start, int length, Surface surface);

sealed class Materials(Game game, string folder)
{
    private readonly Dictionary<string, string?> textures = [];
    private readonly Dictionary<string, Surface> library = [];
    private string? Map(string? asset, int size)
    {
        if (asset == null) return null;
        if (textures.TryGetValue(asset, out string? value)) return value;
        var file = Regex.Replace(Path.GetFileName(asset), "[^A-Za-z0-9_-]", "_") + "_" + size;
        try
        {
            Pixels.Read(game, asset, size).Save(Path.Combine(folder, file + ".png"));
            textures[asset] = file;
            return file;
        }
        catch (Exception e)
        {
            Console.Error.WriteLine($"Texture {asset}: {e.Message}");
            textures[asset] = null;
            return null;
        }
    }

    public Surface Get(string? input, bool cargo)
    {
        string name = input ?? "";
        if (library.TryGetValue(name, out var surface)) return surface;
        var s = Resolve(name, cargo);
        library[name] = s;
        return s;
    }
    private Surface Resolve(string name, bool cargo)
    {
        if (name.Contains("DecalColor", StringComparison.OrdinalIgnoreCase))
            return new(name, "decal", Map("ColorAtlas_Alb", 2048), null, Map("ColorAtlas_Nor", 1024));
        if (name.Contains("Decal_Normal", StringComparison.OrdinalIgnoreCase))
            return new(name, "panel", null, Map("PanelAtlas_Mask", 1024), Map("PanelAtlas_Nor", 1024));
        if (name.Contains("Glass", StringComparison.OrdinalIgnoreCase)) return new(name, "glass");
        if (name.Contains("Liquid") || name.Contains("Effect")) return new(name, "fluid");
        if (!game.Exists(name)) return new(name, cargo ? "object" : "factory");

        var values = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        string? tint = null;
        string? m = name;
        try
        {
            for (int i = 0; i < 4 && m != null; i++)
            {
                var p = game.Details(m).FirstOrDefault(v => v["Type"]?.ToString() == "MaterialInstanceConstant")?["Properties"];
                if (p == null) break;
                foreach (var t in p["TextureParameterValues"] ?? new JArray())
                {
                    var key = t["ParameterInfo"]?["Name"]?.ToString();
                    var path = Game.Asset(t["ParameterValue"]);
                    if (key != null && path != null) values.TryAdd(key, path);
                }
                foreach (var c in p["VectorParameterValues"] ?? new JArray())
                    if (c["ParameterInfo"]?["Name"]?.ToString() == "Tint") tint ??= c["ParameterValue"]?["Hex"]?.ToString();
                m = Game.Asset(p["Parent"]);
                if (m?.Contains("MI_Factory_Base") == true) break;
            }
        }
        catch (Exception e) { Console.Error.WriteLine($"Material {name}: {e.Message}"); }
        string? Texture(params string[] keys) => keys.Select(k => values.GetValueOrDefault(k)).FirstOrDefault(v => v != null);
        var albedo = Texture("Albedo", "TX_Albedo", "BaseColor", "BaseColour", "Base Color", "BaseColorTexture", "Diffuse");
        var masks = Texture("AOMasks", "TX_AOMasks", "AO Masks");
        if (albedo?.Contains("FactoryBase") == true) return new(name, "factory", ao: Map(Texture("AO"), 1024));
        if (albedo != null || cargo)
        {
            int res = cargo ? 256 : 1024;
            return new(name, "object", Map(albedo, res), Map(masks, res), Map(Texture("Normal", "TX_Normal", "Normals"), res), tint);
        }
        return new(name, "factory", ao: Map(Texture("AO"), 1024));
    }
}

sealed class Model(Materials materials, bool cargo = false)
{
    // Interleaved meter coordinates, normals, UV0 and UV1. Keep the high
    // detail mesh, original topology and unmodified triangle coordinates.
    readonly List<float> vertices = [];
    readonly List<int> indices = [];
    readonly List<Batch> groups = [];
    public int Triangles => indices.Count / 3;
    public int Components { get; private set; }
    public static Vector3 Vec(JToken? v, float fallback = 0) => new(
        (float?)v?["X"] ?? fallback, (float?)v?["Y"] ?? fallback, (float?)v?["Z"] ?? fallback);
    public static Matrix4x4 Transform(JToken? props)
    {
        var rot = props?["RelativeRotation"];
        const float k = MathF.PI / 180;
        return Matrix4x4.CreateScale(Vec(props?["RelativeScale3D"], 1)) *
            Matrix4x4.CreateRotationX(-k * ((float?)rot?["Roll"] ?? 0)) *
            Matrix4x4.CreateRotationY(-k * ((float?)rot?["Pitch"] ?? 0)) *
            Matrix4x4.CreateRotationZ(k * ((float?)rot?["Yaw"] ?? 0)) *
            Matrix4x4.CreateTranslation(Vec(props?["RelativeLocation"]));
    }

    public void Add(UObject mesh, Matrix4x4 transform)
    {
        int offset = vertices.Count / 10;
        if (!Matrix4x4.Invert(transform, out var inverse)) return;
        var rotation = Matrix4x4.Transpose(inverse);
        void Vertex(FVector pos, FPackedNormal normal, FMeshUVFloat[] uvs)
        {
            var p = Vector3.Transform(new Vector3(pos.X, pos.Y, pos.Z), transform) * .01f;
            var n = Vector3.Normalize(Vector3.TransformNormal((Vector3)normal, rotation));
            var u = uvs[0]; var v = uvs.Length > 1 ? uvs[1] : u;
            vertices.Add(p.Y); vertices.Add(p.Z); vertices.Add(-p.X);
            vertices.Add(n.Y); vertices.Add(n.Z); vertices.Add(-n.X);
            vertices.Add(u.U); vertices.Add(u.V); vertices.Add(v.U); vertices.Add(v.V);
        }
        void Section(uint[] source, int start, int count, string? name)
        {
            if (count < 1) return;
            int first = indices.Count;
            bool flip = false;
            // Determine winding from normals, accounting for mirrored parts and
            // Unreal's left-handed coordinates. Inspect a non-degenerate face.
            Vector3 Get(int i, int attribute)
            {
                int at = i * 10 + attribute;
                return new Vector3(vertices[at], vertices[at + 1], vertices[at + 2]);
            }
            bool decided = false;
            for (int i = start; i < start + count * 3; i += 3)
            {
                int a = (int)source[i] + offset, b = (int)source[i + 1] + offset, c = (int)source[i + 2] + offset;
                if (!decided)
                {
                    var d = Vector3.Dot(Vector3.Cross(Get(b, 0) - Get(a, 0), Get(c, 0) - Get(a, 0)), Get(a, 3) + Get(b, 3) + Get(c, 3));
                    if (Math.Abs(d) > 1e-8) { flip = d < 0; decided = true; }
                }
                indices.Add(a); indices.Add(flip ? c : b); indices.Add(flip ? b : c);
            }
            groups.Add(new Batch(first, indices.Count - first, materials.Get(name, cargo)));
        }
        if (mesh is UStaticMesh s)
        {
            var lod = s.RenderData?.LODs?.FirstOrDefault(l => l.PositionVertexBuffer?.Verts.Length > 0 && l.IndexBuffer?.Buffer != null);
            if (lod?.PositionVertexBuffer == null || lod.VertexBuffer == null || lod.IndexBuffer?.Buffer == null) return;
            var pos = lod.PositionVertexBuffer.Verts;
            for (int i = 0; i < pos.Length; i++)
            {
                var v = lod.VertexBuffer.UV[i];
                Vertex(pos[i], v.Normal[2], v.UV);
            }
            foreach (var g in lod.Sections)
                Section(lod.IndexBuffer.Buffer, g.FirstIndex, g.NumTriangles, s.Materials.ElementAtOrDefault(g.MaterialIndex)?.Name);
        }
        else if (mesh is USkeletalMesh sk)
        {
            // The planner displays the reference pose. No animation streams,
            // bones, scripts or sound are included in the local mesh cache.
            var lod = sk.LODModels?.FirstOrDefault(l => l.VertexBufferGPUSkin?.GetVertexCount() > 0 && l.Indices?.Buffer != null);
            if (lod?.Indices?.Buffer == null) return;
            var buffer = lod.VertexBufferGPUSkin;
            for (int i = 0; i < buffer.GetVertexCount(); i++)
            {
                FSkelMeshVertexBase v = buffer.bUseFullPrecisionUVs ? buffer.VertsFloat[i] : buffer.VertsHalf[i];
                Vertex(v.Pos, v.Normal[2], v.UVs);
            }
            foreach (var g in lod.Sections)
                Section(lod.Indices.Buffer, g.BaseIndex, g.NumTriangles, sk.Materials.ElementAtOrDefault(g.MaterialIndex)?.Name);
        }
        else return;
        Components++;
    }

    public void Save(string path)
    {
        if (indices.Count == 0 || vertices.Any(v => !float.IsFinite(v))) throw new InvalidDataException("No supported mesh data.");
        var meta = Encoding.UTF8.GetBytes(JsonConvert.SerializeObject(new { version = 1, groups, vertices = vertices.Count / 10, indices = indices.Count }));
        using var stream = File.Create(path);
        using var gzip = new GZipStream(stream, CompressionLevel.Fastest);
        using var writer = new BinaryWriter(gzip);
        writer.Write(meta.Length);
        writer.Write(meta);
        for (int i = meta.Length; i % 4 != 0; i++) writer.Write((byte)0);
        foreach (float v in vertices) writer.Write(v);
        foreach (int index in indices) writer.Write(index);
    }
}

