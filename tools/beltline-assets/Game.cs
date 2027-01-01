using System.Text;
using CUE4Parse.FileProvider;
using CUE4Parse.MappingsProvider.Usmap;
using CUE4Parse.UE4.Assets.Exports;
using CUE4Parse.UE4.Objects.Core.Misc;
using CUE4Parse.UE4.Objects.Core.Serialization;
using CUE4Parse.UE4.Versions;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

// Only the game's CommunityResources metadata and mounted, readable base-game
// packages are used. The provider is not pointed at Mods, saves or user data.
sealed class Game : IDisposable
{
    private readonly DefaultFileProvider provider;
    private readonly Dictionary<string, string> byName = new(StringComparer.OrdinalIgnoreCase);
    private readonly Dictionary<string, JArray> metadata = new(StringComparer.OrdinalIgnoreCase);

    public Game(string installation)
    {
        string resources = Path.Combine(installation, "CommunityResources");
        var rows = JArray.Parse(File.ReadAllText(Path.Combine(resources, "CustomVersions.json"), Encoding.Unicode));
        var versions = new FCustomVersionContainer(rows.Select(row =>
            new FCustomVersion(new FGuid(row["Key"]!.ToString().Replace("-", "")), (int)row["Version"]!)));
        var map = new GameMappings(Path.Combine(resources, "FactoryGame.usmap"));
        var version = new VersionContainer(map.Engine, customVersions: versions);
        provider = new DefaultFileProvider(Path.Combine(installation, "FactoryGame/Content/Paks"),
            SearchOption.TopDirectoryOnly, version, StringComparer.OrdinalIgnoreCase);
        provider.MappingsContainer = map;
        provider.Initialize();
        provider.Mount();
        provider.PostMount();
        foreach (var path in provider.Files.Keys)
            if (path.StartsWith("FactoryGame/Content/FactoryGame/") && path.EndsWith(".uasset"))
                byName.TryAdd(Path.GetFileNameWithoutExtension(path), path);
        if (byName.Count == 0) throw new InvalidDataException("No readable base-game packages found.");
    }

    public static string? Asset(JToken? reference)
    {
        string? path = (reference as JObject)?["ObjectPath"]?.ToString();
        return path?.Split('.')[0];
    }

    public UObject[] ReadWorld() => provider.LoadPackage(
        "FactoryGame/Content/FactoryGame/Map/GameLevel01/Persistent_Level.umap").GetExports().ToArray();

    public bool Exists(string name) => byName.ContainsKey(name);

    public IEnumerable<UObject> Objects(string asset)
    {
        string path = asset.StartsWith('/') ? asset + ".uasset" : byName[asset];
        return provider.LoadPackage(path).GetExports();
    }

    public JArray Details(string asset)
    {
        if (!metadata.TryGetValue(asset, out var rows))
        {
            rows = JArray.Parse(JsonConvert.SerializeObject(Objects(asset).ToArray()));
            metadata[asset] = rows;
        }
        return rows;
    }

    public JObject? Defaults(string name) => Details(name)
        .FirstOrDefault(o => o["Name"]?.ToString().StartsWith("Default__") == true)?["Properties"] as JObject;

    public void Dispose() => provider.Dispose();
}

// Shipping UE 5.6 mappings use v1 optional fields with no inner descriptor.
// Current usmap readers expect an inner descriptor on those 44 unused fields.
// Normalize them as opaque in RAM. Never alter the installation or save a map.
sealed class GameMappings : UsmapTypeMappingsProvider
{
    private readonly string path;
    public EGame Engine { get; private set; }

    public GameMappings(string path)
    {
        this.path = path;
        Reload();
    }

    public override void Reload()
    {
        byte[] bytes = File.ReadAllBytes(path);
        using var reader = new BinaryReader(new MemoryStream(bytes));
        if (reader.ReadUInt16() != 0x30c4) throw new InvalidDataException("Unrecognized game mapping file.");
        byte v = reader.ReadByte();
        if (v != 1 || reader.ReadInt32() != 1)
            throw new InvalidDataException("This adapter expects Satisfactory's v1 versioned game mapping file.");
        reader.ReadInt32();
        int package = reader.ReadInt32();
        Engine = package switch
        {
            1017 => EGame.GAME_UE5_6,
            1013 => EGame.GAME_UE5_5,
            _ => throw new InvalidDataException($"Unsupported Unreal package version {package}.")
        };
        try { Load(bytes); }
        catch (ArgumentOutOfRangeException)
        {
            reader.BaseStream.Seek(20L * reader.ReadInt32() + 4, SeekOrigin.Current);
            if (reader.ReadByte() != 0) throw new InvalidDataException("Incompatible compressed game mapping.");
            reader.ReadUInt64();
            int names = reader.ReadInt32();
            for (int i = 0; i < names; i++) reader.BaseStream.Seek(reader.ReadByte(), SeekOrigin.Current);
            int enums = reader.ReadInt32();
            for (int i = 0; i < enums; i++)
            {
                reader.ReadInt32();
                reader.BaseStream.Seek(4 * reader.ReadByte(), SeekOrigin.Current);
            }
            int structs = reader.ReadInt32();
            for (int i = 0; i < structs; i++)
            {
                reader.BaseStream.Seek(10, SeekOrigin.Current);
                int n = reader.ReadUInt16();
                for (int j = 0; j < n; j++)
                {
                    reader.BaseStream.Seek(7, SeekOrigin.Current);
                    ReadType();
                }
            }
            Load(bytes);
        }

        void ReadType()
        {
            switch (reader.ReadByte())
            {
                case 8:
                case 25: ReadType(); break;
                case 9: reader.ReadInt32(); break;
                case 24: ReadType(); ReadType(); break;
                case 26: ReadType(); reader.ReadInt32(); break;
                case 28: bytes[reader.BaseStream.Position - 1] = 255; break;
            }
        }
    }
}

