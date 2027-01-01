using Newtonsoft.Json.Linq;
using Newtonsoft.Json;

if (args.Length != 3)
{
    Console.Error.WriteLine("Run npm run assets to read your local Satisfactory installation.");
    return 2;
}
string output = Path.GetFullPath(args[1]);
Directory.CreateDirectory(output);
using var game = new Game(args[0]);
var catalog = JObject.Parse(File.ReadAllText(args[2]));
var machines = ((JObject)catalog["machines"]!).Properties().ToArray();
var descriptors = ((JObject)catalog["items"]!).Properties().Select(p => p.Name)
    .Concat(machines.Select(p => p.Value["descriptor"]!.ToString())).Distinct().ToArray();
var icons = new List<string>();
var cargo = new Dictionary<string, string>();
foreach (var id in descriptors)
{
    try
    {
        string name = id[..^2];
        if (!game.Exists(name)) throw new InvalidDataException("Descriptor not found.");
        var props = game.Defaults(name);
        var mesh = Game.Asset(props?["mConveyorMesh"]);
        if (mesh != null && !mesh.Contains("1M_Cube_Chamfer")) cargo[id] = mesh;
        var asset = Game.Asset(props?["mPersistentBigIcon"]) ?? Game.Asset(props?["mSmallIcon"]);
        if (asset == null) throw new InvalidDataException("No icon.");
        Pixels.Read(game, asset, 256).Save(Path.Combine(output, id + ".png"));
        icons.Add(id);
    }
    catch (Exception e) { Console.Error.WriteLine($"{id}: {e.Message}"); }
}
Console.WriteLine($"{icons.Count}/{descriptors.Length} local icons, {cargo.Count} conveyor mesh references.");
var materials = new Materials(game, output);
var models = new Dictionary<string, object>();
var additional = new[]{"Build_Foundation_8x1_01_C","Build_ConveyorBeltMk1_C","Build_ConveyorBeltMk2_C","Build_ConveyorBeltMk3_C","Build_ConveyorBeltMk4_C","Build_ConveyorBeltMk5_C","Build_ConveyorBeltMk6_C","Build_StorageContainerMk1_C","Build_StorageContainerMk2_C","Build_ConveyorAttachmentSplitter_C","Build_ConveyorAttachmentMerger_C","Build_GeneratorCoal_C","Build_GeneratorFuel_C","Build_GeneratorNuclear_C","Build_TrainStation_C","Build_TrainDockingStation_C","Build_PowerStorageMk1_C","Build_ResourceSink_C",
    "Build_PowerPoleMk1_C","Build_PowerPoleMk2_C","Build_PowerPoleMk3_C","Build_PowerPoleWall_C","Build_PowerPoleWallDouble_C",
    "Build_PowerPoleWall_Mk2_C","Build_PowerPoleWall_Mk3_C","Build_PowerPoleWallDouble_Mk2_C","Build_PowerPoleWallDouble_Mk3_C",
    "Build_PipeStorageTank_C","Build_IndustrialTank_C","Build_PipelineJunction_Cross_C","Build_PipelineJunction_T_C",
    "Build_ConveyorAttachmentSplitterProgrammable_C","Build_ConveyorAttachmentSplitterSmart_C","Build_CentralStorage_C",
    "Build_RailroadPathSignal_C","Build_RailroadBlockSignal_C","Build_TrainDockingStationLiquid_C","Build_FluidTruckStation_C",
    "Build_TruckStation_C","Build_DroneStation_C","Build_GeneratorBiomass_C","Build_AlienPowerBuilding_C","Build_GeneratorBiomass_Automated_C","Build_GeneratorGeoThermal_C",
    "Build_PriorityPowerSwitch_C","Build_PowerSwitch_C","Build_PowerTower_C","Build_PowerTowerPlatform_C","Build_ConveyorAttachmentMergerPriority_C",
    "BP_Truck_C","BP_Tractor_C","BP_Explorer_C","BP_Locomotive_C","BP_FreightWagon_C","BP_DroneTransport_C"
};
foreach (var id in machines.Select(p => p.Name).Concat(additional))
{
    try { models[id] = Buildings.Read(game, materials, id, output); }
    catch (Exception e) { Console.Error.WriteLine($"{id}: {e.Message}"); }
}
for (var tier = 1; tier <= 6; tier++)
{
    string group = $"Build_ConveyorLiftMk{tier}";
    var data = game.Details(group);
    foreach (var key in new[] { "Bottom", "Top", "Mid", "Shelf", "Bellow" })
    {
        var id = group + "_" + key;
        var path = data.Select(o => Game.Asset(o["Properties"]?["m" + key + "Mesh"])).FirstOrDefault(p => p != null);
        if (path == null) continue;
        try
        {
            var model = new Model(materials);
            model.Add(game.Objects(path).OfType<CUE4Parse.UE4.Assets.Exports.StaticMesh.UStaticMesh>().First(), System.Numerics.Matrix4x4.Identity);
            model.Save(Path.Combine(output, id + ".bin"));
            models[id] = new { ports = Array.Empty<object>(), triangles = model.Triangles, components = 1 };
        }
        catch (Exception e) { Console.Error.WriteLine($"{id}: {e.Message}"); }
    }
}
Console.WriteLine($"{models.Count} building meshes cached.");
var contents = new List<string>();
foreach (var (id, mesh) in cargo)
{
    try
    {
        Buildings.Cargo(game, materials, id, mesh, output);
        contents.Add(id);
    }
    catch (Exception e) { Console.Error.WriteLine($"{id}: {e.Message}"); }
}
Console.WriteLine($"{contents.Count} cargo models cached.");
bool atlas = false;
try
{
    Atlas.Write(game, output);
    atlas = true;
}
catch (Exception e) { Console.Error.WriteLine($"World map unavailable: {e.Message}"); }
var revision = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds().ToString();
var manifest = new { version = 1, revision, icons, models, cargo = contents, atlas };
var temporary = Path.Combine(output, "manifest.tmp");
File.WriteAllText(temporary, JsonConvert.SerializeObject(manifest));
File.Move(temporary, Path.Combine(output, "manifest.json"), true);
return 0;

