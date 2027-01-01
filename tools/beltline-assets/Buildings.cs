using System.Numerics;
using CUE4Parse.UE4.Assets.Exports;
using CUE4Parse.UE4.Assets.Exports.SkeletalMesh;
using CUE4Parse.UE4.Assets.Exports.StaticMesh;
using Newtonsoft.Json.Linq;

static class Buildings
{
    public static object Read(Game game, Materials materials, string id, string output)
    {
        var data = game.Details(id[..^2]);
        var model = new Model(materials);
        var ports = new List<object>();
        var components = new Dictionary<string, UObject>();
        // Each SCS node stores a template component and its child nodes. Walk
        // the hierarchy to bring local component transforms into actor space.
        var templates = new Dictionary<string, JToken>();
        var parents = new Dictionary<string, string>();
        foreach (var node in data.Where(n => n["Type"]?.ToString() == "SCS_Node"))
        {
            var props = node["Properties"];
            string? key = node["Name"]?.ToString();
            if (key == null || props == null) continue;
            var component = Instance(props["ComponentTemplate"]);
            if (component != null) templates[component] = node;
            foreach (var child in props["ChildNodes"] ?? new JArray())
            {
                string? name = Instance(child);
                if (name != null && component != null) parents[name] = component;
            }
        }
        string? Instance(JToken? v) => v?["ObjectName"]?.ToString().TrimEnd('\'').Split('.').Last().Split(':').Last().Split('\'').Last();
        Matrix4x4 World(JToken node)
        {
            var mat = Model.Transform(node["Properties"]);
            var seen = new HashSet<string>();
            while (templates.TryGetValue(node["Name"]!.ToString(), out var owner) &&
                  parents.TryGetValue(owner["Name"]!.ToString(), out var parent) && seen.Add(parent))
            {
                var part = data.FirstOrDefault(t => t["Name"]?.ToString() == parent);
                if (part == null) break;
                mat *= Model.Transform(part["Properties"]);
                node = part;
            }
            return mat;
        }
        foreach (var node in data)
        {
            var props = node["Properties"];
            if (props == null) continue;
            string name = node["Name"]?.ToString().Replace("_GEN_VARIABLE", "") ?? "";
            string type = node["Type"]?.ToString() ?? "";
            if (type.Contains("ConnectionComponent") && props["RelativeLocation"] != null)
            {
                var t = World(node);
                var p = t.Translation * .01f;
                var yaw = MathF.Atan2(t.M12, t.M11) * 180 / MathF.PI;
                ports.Add(new { type, name, position = new[] { p.X, p.Y, p.Z }, yaw });
            }
            if (type == "AbstractInstanceDataObject")
            {
                foreach (var component in props["Instances"] ?? new JArray())
                {
                    var asset = Game.Asset(component["StaticMesh"]);
                    if (asset == null) continue;
                    var t = component["RelativeTransform"];
                    var r = t?["Rotation"];
                    var q = new Quaternion(Model.Vec(r), (float?)r?["W"] ?? 1);
                    var mat = Matrix4x4.CreateScale(Model.Vec(t?["Scale3D"], 1)) * Matrix4x4.CreateFromQuaternion(q) *
                        Matrix4x4.CreateTranslation(Model.Vec(t?["Translation"]));
                    model.Add(game.Objects(asset).OfType<UStaticMesh>().First(), mat);
                }
            }
            var path = Game.Asset(props["StaticMesh"]) ?? Game.Asset(props["mMesh"]) ?? Game.Asset(props["SkinnedAsset"]) ?? Game.Asset(props["SkeletalMesh"]);
            // A vehicle's default mMesh points to its VehicleMesh component.
            // The component itself holds the actual mesh in SkinnedAsset.
            if (path == null || path.Contains("1M_Cube_Chamfer") || path.EndsWith("/" + id[..^2], StringComparison.OrdinalIgnoreCase)) continue;
            if (path.EndsWith("/SM_AlienPower_proxy", StringComparison.OrdinalIgnoreCase)) continue;
            try
            {
                if (!components.TryGetValue(path, out var obj))
                    components[path] = obj = game.Objects(path).First(x => x is UStaticMesh or USkeletalMesh);
                model.Add(obj, World(node));
            }
            catch (Exception e) { Console.Error.WriteLine($"{id} {name}: {e.Message}"); }
        }
        model.Save(Path.Combine(output, id + ".bin"));
        return new { ports, triangles = model.Triangles, components = model.Components };
    }

    public static void Cargo(Game game, Materials materials, string id, string path, string output)
    {
        var data = game.Objects(path).OfType<UStaticMesh>().First();
        var model = new Model(materials, true);
        model.Add(data, Matrix4x4.Identity);
        model.Save(Path.Combine(output, id + ".bin"));
    }
}

