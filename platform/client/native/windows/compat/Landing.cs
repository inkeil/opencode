using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.Windows.Forms;

partial class Campus : Form
{
    private Label note;
    private Button primary;
    private Button secondary;
    private ComboBox spaces;
    private Label identity;

    private void LayoutCampus(Image logo)
    {
        SuspendLayout();
        AutoScaleDimensions = new SizeF(96F, 96F);
        AutoScaleMode = AutoScaleMode.Dpi;
        Font = new Font("Microsoft YaHei UI", 10F, FontStyle.Regular, GraphicsUnit.Point);
        Text = "数智黄淮";
        StartPosition = FormStartPosition.CenterScreen;
        FormBorderStyle = FormBorderStyle.FixedSingle;
        MaximizeBox = false;
        BackColor = Color.White;
        ForeColor = Color.FromArgb(21, 42, 62);
        ClientSize = new Size(780, 436);

        var content = new TableLayoutPanel {
            Dock = DockStyle.Fill, ColumnCount = 1, RowCount = 7,
            Padding = new Padding(46, 0, 46, 0), Margin = Padding.Empty
        };
        content.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        content.RowStyles.Add(new RowStyle(SizeType.Percent, 46));
        for (int i = 0; i < 5; ++i) content.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        content.RowStyles.Add(new RowStyle(SizeType.Percent, 54));
        content.Controls.Add(new Label {
            Text = "进入工作台", Font = new Font(Font.FontFamily, 18F, FontStyle.Bold),
            AutoSize = true, Margin = new Padding(0, 0, 0, 12), UseMnemonic = false
        }, 0, 1);
        note = new Label {
            Text = "请在浏览器中完成校园认证并确认授权。\r\n返回这里，选择工作区即可开始使用。",
            ForeColor = Color.FromArgb(78, 99, 120), AutoSize = true, UseMnemonic = false,
            MaximumSize = new Size(376, 0), Margin = new Padding(0, 0, 0, 20)
        };
        content.Controls.Add(note, 0, 2);
        identity = new Label {
            Visible = false, Anchor = AnchorStyles.Left | AnchorStyles.Right, Height = 24,
            TextAlign = ContentAlignment.MiddleLeft, AutoEllipsis = true, UseMnemonic = false,
            ForeColor = Color.FromArgb(0, 78, 140), Margin = new Padding(0, 0, 0, 6)
        };
        content.Controls.Add(identity, 0, 3);
        spaces = new ComboBox {
            Visible = false, DropDownStyle = ComboBoxStyle.DropDownList,
            Anchor = AnchorStyles.Left | AnchorStyles.Right, Font = new Font(Font.FontFamily, 11F),
            Margin = new Padding(3, 0, 3, 20), AccessibleName = "工作区", TabIndex = 0
        };
        content.Controls.Add(spaces, 0, 4);

        var buttons = new TableLayoutPanel {
            Dock = DockStyle.Fill, Height = 44, Margin = new Padding(3, 2, 3, 0),
            ColumnCount = 2, RowCount = 1, TabIndex = 1
        };
        buttons.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        buttons.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
        primary = new CampusButton(true) {
            Text = "在浏览器中登录", TabIndex = 0, Margin = Padding.Empty
        };
        secondary = new CampusButton(false) {
            Visible = false, Text = "取消", TabIndex = 1, Width = 116, Margin = new Padding(12, 0, 0, 0)
        };
        buttons.Controls.Add(primary, 0, 0);
        buttons.Controls.Add(secondary, 1, 0);
        content.Controls.Add(buttons, 0, 5);

        var right = new Panel { Dock = DockStyle.Fill };
        right.Controls.Add(content);
        right.Controls.Add(new GatewayCaption { Dock = DockStyle.Bottom, Height = 64 });
        Controls.Add(right);
        Controls.Add(new CampusBanner(logo) { Dock = DockStyle.Left, Width = 308 });
        ResumeLayout(true);
    }

    private sealed class CampusBanner : Control
    {
        private readonly Image mark;

        internal CampusBanner(Image logo)
        {
            mark = logo == null ? null : (Image)logo.Clone();
            DoubleBuffered = true;
            ResizeRedraw = true;
            BackColor = Color.FromArgb(0, 78, 140);
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing && mark != null) mark.Dispose();
            base.Dispose(disposing);
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
            g.TextRenderingHint = TextRenderingHint.ClearTypeGridFit;
            g.ScaleTransform(Width / 308F, Height / 436F);
            using (var background = new LinearGradientBrush(
                new Point(0, 0), new Point(308, 436), BackColor, Color.FromArgb(0, 40, 79)))
                g.FillRectangle(background, 0, 0, 308, 436);
            for (int i = 0; i < 23; i++)
            {
                using (var pen = new Pen(Color.FromArgb(78 - i * 2, 170, 218, 255), 0.85F))
                    g.DrawBezier(pen, -6, 316 + 4 * i, 93, 469 - 5 * i, 208, 303 + 3 * i, 314, 363 - i);
            }
            if (mark != null)
            {
                float ratio = 86F / Math.Max(mark.Width, mark.Height);
                float w = mark.Width * ratio, h = mark.Height * ratio;
                g.DrawImage(mark, 78F - w / 2, 93F - h / 2, w, h);
            }
            using (var title = new Font("Microsoft YaHei UI", 35F, FontStyle.Bold, GraphicsUnit.Pixel))
            using (var english = new Font("Segoe UI Semibold", 13F, FontStyle.Regular, GraphicsUnit.Pixel))
            using (var subtitle = new Font("Microsoft YaHei UI", 17F, FontStyle.Regular, GraphicsUnit.Pixel))
            using (var pale = new SolidBrush(Color.FromArgb(217, 235, 253)))
            using (var gold = new SolidBrush(Color.FromArgb(243, 173, 0)))
            {
                g.DrawString("数智黄淮", title, Brushes.White, 34, 155);
                g.DrawString("SMART HUANGHUAI", english, pale, 38, 208);
                g.FillRectangle(gold, 40, 250, 36, 3);
                g.DrawString("黄淮学院智能体工作台", subtitle, Brushes.White, 36, 271);
            }
        }
    }

    private sealed class GatewayCaption : Control
    {
        internal GatewayCaption()
        {
            DoubleBuffered = true;
            AccessibleName = "校园网关 " + GatewayOrigin;
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.TextRenderingHint = TextRenderingHint.ClearTypeGridFit;
            g.ScaleTransform(Width / 472F, Height / 64F);
            using (var line = new Pen(Color.FromArgb(226, 233, 239)))
            using (var outline = new Pen(Color.FromArgb(85, 112, 135), 1.35F))
            using (var text = new SolidBrush(Color.FromArgb(85, 107, 127)))
            using (var font = new Font("Microsoft YaHei UI", 12F, FontStyle.Regular, GraphicsUnit.Pixel))
            using (var url = new Font("Segoe UI", 13F, FontStyle.Regular, GraphicsUnit.Pixel))
            {
                g.DrawLine(line, 49, 1, 423, 1);
                g.DrawArc(outline, 53, 24, 7, 9, 180, 180);
                g.DrawRectangle(outline, 51, 29, 11, 9);
                g.DrawLine(outline, 56.5F, 32, 56.5F, 35);
                g.DrawString("校园网关", font, text, 69, 23);
                g.DrawString(GatewayOrigin, url, text, 130, 22);
            }
        }
    }

    private sealed class CampusButton : Button
    {
        private readonly bool filled;

        internal CampusButton(bool main)
        {
            filled = main;
            FlatStyle = FlatStyle.Flat;
            FlatAppearance.BorderSize = 0;
            Dock = DockStyle.Fill;
            Cursor = Cursors.Hand;
            Font = new Font("Microsoft YaHei UI", 10.5F, FontStyle.Regular);
            DoubleBuffered = true;
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.Clear(Color.White);
            if (Height < 4 || Width < 4) return;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            bool hover = Enabled && ClientRectangle.Contains(PointToClient(Cursor.Position));
            var blue = Color.FromArgb(0, 78, 140);
            var ink = Enabled ? (filled ? Color.White : blue) : Color.FromArgb(111, 128, 145);
            var fill = !Enabled ? Color.FromArgb(233, 239, 244)
                : filled ? (hover ? Color.FromArgb(0, 62, 115) : blue)
                : hover ? Color.FromArgb(237, 246, 253) : Color.White;
            float d = Math.Min(Math.Min(Width, Height) - 2, Height * 0.33F);
            using (var path = new GraphicsPath())
            using (var brush = new SolidBrush(fill))
            using (var edge = new Pen(Color.FromArgb(190, 204, 217)))
            {
                path.AddArc(1, 1, d, d, 180, 90);
                path.AddArc(Width - 1 - d, 1, d, d, 270, 90);
                path.AddArc(Width - 1 - d, Height - 1 - d, d, d, 0, 90);
                path.AddArc(1, Height - 1 - d, d, d, 90, 90);
                path.CloseFigure();
                g.FillPath(brush, path);
                if (!filled) g.DrawPath(edge, path);
            }
            TextRenderer.DrawText(g, Text, Font, ClientRectangle, ink, TextFormatFlags.HorizontalCenter |
                TextFormatFlags.VerticalCenter | TextFormatFlags.SingleLine | TextFormatFlags.EndEllipsis |
                TextFormatFlags.NoPrefix);
            if (Focused && ShowFocusCues)
                ControlPaint.DrawFocusRectangle(g, Rectangle.Inflate(ClientRectangle, -5, -5), ink, fill);
        }
    }
}
