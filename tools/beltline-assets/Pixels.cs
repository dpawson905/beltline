using System.Buffers.Binary;
using System.IO.Compression;
using System.IO.Hashing;
using AssetRipper.TextureDecoder.Bc;
using AssetRipper.TextureDecoder.Rgb.Formats;
using CUE4Parse.UE4.Assets.Exports.Texture;

// Decode the game's native mip level and write it as lossless RGBA PNG.
sealed record Pixels(byte[] Rgba, int Width, int Height)
{
    public static Pixels Read(Game game, string asset, int maximum)
    {
        var texture = game.Objects(asset).OfType<UTexture2D>().First();
        var mip = texture.GetMip(texture.GetMipIndexByMaxSize(maximum))
            ?? throw new InvalidDataException("No texture mip found.");
        int w = mip.SizeX, h = mip.SizeY;
        var data = mip.BulkData?.Data ?? throw new InvalidDataException("Texture pixels unavailable.");
        if (w < 1 || h < 1 || w > 8192 || h > 8192) throw new InvalidDataException("Invalid texture size.");
        byte[] rgba;
        switch (texture.Format)
        {
            case EPixelFormat.PF_DXT1: Bc1.Decompress<ColorRGBA<byte>, byte>(data, w, h, out rgba); break;
            case EPixelFormat.PF_DXT5: Bc3.Decompress<ColorRGBA<byte>, byte>(data, w, h, out rgba); break;
            case EPixelFormat.PF_BC7: Bc7.Decompress<ColorRGBA<byte>, byte>(data, w, h, out rgba); break;
            case EPixelFormat.PF_BC5:
                Bc5.Decompress<ColorRGBA<byte>, byte>(data, w, h, out rgba);
                for (int i = 0; i < rgba.Length; i += 4)
                {
                    float x = rgba[i] / 127.5f - 1, y = rgba[i + 1] / 127.5f - 1;
                    rgba[i + 2] = (byte)Math.Clamp(127.5f * (1 + MathF.Sqrt(MathF.Max(0, 1 - x * x - y * y))), 0, 255);
                    rgba[i + 3] = 255;
                }
                break;
            case EPixelFormat.PF_B8G8R8A8:
                rgba = data.ToArray();
                for (int i = 0; i < rgba.Length; i += 4) (rgba[i], rgba[i + 2]) = (rgba[i + 2], rgba[i]);
                break;
            case EPixelFormat.PF_G8:
                rgba = new byte[w * h * 4];
                for (int i = 0; i < w * h; i++)
                {
                    rgba[4 * i] = rgba[4 * i + 1] = rgba[4 * i + 2] = data[i];
                    rgba[4 * i + 3] = 255;
                }
                break;
            default: throw new NotSupportedException("Unsupported texture format " + texture.Format);
        }
        return new Pixels(rgba, w, h);
    }

    public void Save(string path)
    {
        using var file = File.Create(path);
        file.Write([137, 80, 78, 71, 13, 10, 26, 10]);
        Span<byte> header = stackalloc byte[13];
        BinaryPrimitives.WriteInt32BigEndian(header, Width);
        BinaryPrimitives.WriteInt32BigEndian(header[4..], Height);
        header[8] = 8; header[9] = 6; header[10] = 0; header[11] = 0; header[12] = 0;
        Chunk("IHDR"u8, header);
        using var buffer = new MemoryStream();
        using (var z = new ZLibStream(buffer, CompressionLevel.Fastest, true))
            for (int i = 0; i < Height; i++)
            {
                z.WriteByte(0);
                z.Write(Rgba, i * Width * 4, Width * 4);
            }
        Chunk("IDAT"u8, buffer.GetBuffer().AsSpan(0, (int)buffer.Length));
        Chunk("IEND"u8, []);

        void Chunk(ReadOnlySpan<byte> name, ReadOnlySpan<byte> data)
        {
            Span<byte> tmp = stackalloc byte[4];
            BinaryPrimitives.WriteInt32BigEndian(tmp, data.Length);
            file.Write(tmp); file.Write(name); file.Write(data);
            var crc = new Crc32();
            crc.Append(name); crc.Append(data);
            BinaryPrimitives.WriteUInt32BigEndian(tmp, crc.GetCurrentHashAsUInt32());
            file.Write(tmp);
        }
    }
}

