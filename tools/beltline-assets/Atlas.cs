using CUE4Parse.UE4.Assets.Exports.Texture;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using System.IO.Compression;

// The map material references four images, a normalized surface texture
// and a capture actor in the persistent level. Keep them in the local cache.
static class Atlas
{
    public static void Write(Game game, string folder)
    {
        var all = game.ReadWorld();
        JObject Component(JObject props, string key)
        {
            var index = int.Parse(props[key]!["ObjectPath"]!.ToString().Split('.').Last());
            return (JObject)JObject.FromObject(all[index])["Properties"]!;
        }
        var capture = (JObject)JObject.FromObject(all.First(o => o.ExportType == "BP_MinimapCaptureActor_C"))["Properties"]!;
        var center = Component(capture, "RootComponent")["RelativeLocation"]!;
        var width = (double)Component(capture, "CaptureComponent2D")["OrthoWidth"]! / 100;
        var left = (double)center["X"]! / 100 - width / 2;
        var top = (double)center["Y"]! / 100 - width / 2;
        var peak = (double)center["Z"]! / 100;
        var nodes = new List<object>();
        foreach (var obj in all)
        {
            var kind = obj.ExportType switch
            {
                "BP_ResourceNode_C" => "node",
                "BP_ResourceNodeGeyser_C" => "geyser",
                "BP_FrackingCore_C" => "well",
                "BP_FrackingSatellite_C" => "satellite",
                _ => null
            };
            if (kind == null) continue;
            var props = (JObject)JObject.FromObject(obj)["Properties"]!;
            var at = Component(props, "RootComponent")["RelativeLocation"];
            if (at == null) continue;
            var item = props["mResourceClass"]?["ObjectName"]?.ToString().Split('\'').ElementAtOrDefault(1);
            var purity = props["mPurity"]?.ToString() switch
            {
                "RP_Pure" => 2d,
                "RP_Inpure" or "RP_Impure" => .5d,
                _ => 1d
            };
            double Pos(string k) => Math.Round((double)at[k]! / 100, 3);
            nodes.Add(new { id = obj.Name, kind, item, purity, x = Pos("X"), y = Pos("Y"), z = Pos("Z") });
        }
        var texture = game.Objects("HeightData_Test").OfType<UTexture2D>().First();
        var mip = texture.GetMip(0) ?? throw new InvalidDataException("Missing terrain mip.");
        int size = mip.SizeX;
        if (texture.Format != EPixelFormat.PF_R16F || size != mip.SizeY || size > 4096) throw new InvalidDataException("Unsupported terrain.");
        byte[] raw = mip.BulkData?.Data ?? throw new InvalidDataException("No terrain samples.");
        using (var output = Writer("surface"))
        {
            for (int i = 0; i < size * size; i++)
            {
                float value = (float)BitConverter.ToHalf(raw, 2 * i);
                output.Write(value > 0 ? (short)Math.Round(10 * (peak + 1000 * (value - 1))) : short.MinValue);
            }
        }
        Console.WriteLine($"{size} x {size} height field and {nodes.Count} resource locations.");
        const int tile = 1024;
        for (int col = 0; col < 2; col++)
            for (int row = 0; row < 2; row++)
            {
                string id = $"Map_{col}-{row}";
                Pixels.Read(game, id, tile).Save(Path.Combine(folder, $"map-{col}-{row}.png"));
                var image = Pixels.Read(game, id, tile * 4);
                if (image.Width != 4 * tile || image.Height != 4 * tile) throw new InvalidDataException("Unexpected map resolution.");
                for (int tx = 0; tx < 4; tx++)
                    for (int ty = 0; ty < 4; ty++)
                    {
                        var bytes = new byte[tile * tile * 4];
                        for (int y = 0; y < tile; y++)
                            Buffer.BlockCopy(image.Rgba, ((ty * tile + y) * image.Width + tx * tile) * 4, bytes, y * tile * 4, tile * 4);
                        new Pixels(bytes, tile, tile).Save(Path.Combine(folder, $"detail-{4 * col + tx}-{4 * row + ty}.png"));
                    }
            }
        using (var output = Writer("atlas"))
            output.Write(System.Text.Encoding.UTF8.GetBytes(JsonConvert.SerializeObject(new { left, top, width, peak, size, nodes })));
        Console.WriteLine("Local world map ready.");

        BinaryWriter Writer(string name) => new(new GZipStream(File.Create(Path.Combine(folder, name + ".bin")), CompressionLevel.Fastest));
    }
}

