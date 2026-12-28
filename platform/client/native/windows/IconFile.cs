using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;

// Both the build machine and the launcher use the same ICO encoder. DIB frames
// with an AND mask also work with the NSIS resource editor and legacy shells.
public static class IconFile {
    static readonly int[] Sizes = { 16, 24, 32, 48, 64, 128, 256 };

    static int Number(byte[] data, int offset) {
        return data[offset] << 24 | data[offset + 1] << 16 | data[offset + 2] << 8 | data[offset + 3];
    }

    public static byte[] FromPng(byte[] png) {
        if (png == null || png.Length < 57 || png.Length > 131072 ||
            Number(png, 0) != unchecked((int)0x89504e47) || Number(png, 4) != 0x0d0a1a0a ||
            Number(png, 8) != 13 || Number(png, 12) != 0x49484452)
            throw new InvalidDataException("需要 128 KiB 以内的静态 PNG 图标。");
        int width = Number(png, 16), height = Number(png, 20);
        if (width < 1 || width > 1024 || height < 1 || height > 1024)
            throw new InvalidDataException("图标边长须在 1 到 1024 像素之间。");
        for (int pos = 8; ; ) {
            int size = pos + 12 <= png.Length ? Number(png, pos) : -1;
            if (size < 0 || size > png.Length - pos - 12 || Number(png, pos + 4) == 0x6163544c)
                throw new InvalidDataException("请使用完整的静态 PNG 图标。");
            if (size == 0 && Number(png, pos + 4) == 0x49454e44 && pos + 12 == png.Length) break;
            pos += size + 12;
        }
        using (var input = new MemoryStream(png, false))
        using (var image = Image.FromStream(input, false, true))
        using (var output = new MemoryStream())
        using (var writer = new BinaryWriter(output)) {
            if (image.Width != width || image.Height != height || image.RawFormat.Guid != ImageFormat.Png.Guid)
                throw new InvalidDataException("图标的实际格式或尺寸不匹配。");
            writer.Write((short)0);
            writer.Write((short)1);
            writer.Write((short)Sizes.Length);
            int offset = 6 + 16 * Sizes.Length;
            foreach (int size in Sizes) {
                byte edge = size == 256 ? (byte)0 : (byte)size;
                writer.Write(edge);
                writer.Write(edge);
                writer.Write((short)0);
                writer.Write((short)1);
                writer.Write((short)32);
                int length = 40 + size * (4 * size + MaskStride(size));
                writer.Write(length);
                writer.Write(offset);
                offset += length;
            }
            foreach (int size in Sizes) WriteFrame(writer, image, size);
            return output.ToArray();
        }
    }

    static int MaskStride(int size) { return ((size + 31) / 32) * 4; }

    static void WriteFrame(BinaryWriter writer, Image image, int size) {
        writer.Write(40);
        writer.Write(size);
        writer.Write(size * 2);
        writer.Write((short)1);
        writer.Write((short)32);
        writer.Write(0);
        writer.Write(size * size * 4);
        writer.Write(new byte[16]);
        var row = new byte[4 * size];
        var mask = new byte[MaskStride(size) * size];
        using (var target = new Bitmap(size, size, PixelFormat.Format32bppArgb)) {
            using (var graphics = Graphics.FromImage(target))
            using (var attributes = new ImageAttributes()) {
                attributes.SetWrapMode(WrapMode.TileFlipXY);
                graphics.InterpolationMode = InterpolationMode.HighQualityBicubic;
                graphics.PixelOffsetMode = PixelOffsetMode.HighQuality;
                graphics.CompositingMode = CompositingMode.SourceCopy;
                double scale = (double)size / Math.Max(image.Width, image.Height);
                int w = Math.Max(1, (int)Math.Round(image.Width * scale));
                int h = Math.Max(1, (int)Math.Round(image.Height * scale));
                graphics.DrawImage(image, new Rectangle((size - w) / 2, (size - h) / 2, w, h),
                    0, 0, image.Width, image.Height, GraphicsUnit.Pixel, attributes);
            }
            var pixels = target.LockBits(new Rectangle(0, 0, size, size), ImageLockMode.ReadOnly, target.PixelFormat);
            try {
                for (int y = 0; y < size; y++) {
                    Marshal.Copy(IntPtr.Add(pixels.Scan0, (size - 1 - y) * pixels.Stride), row, 0, row.Length);
                    writer.Write(row);
                    for (int x = 0; x < size; x++)
                        if (row[4 * x + 3] == 0) mask[y * MaskStride(size) + x / 8] |= (byte)(128 >> (x % 8));
                }
            } finally { target.UnlockBits(pixels); }
        }
        writer.Write(mask);
    }
}
