// The Windows side of desktop control and voice. Dinos ASW starts it through bridge.ps1 and talks to it in
// JSON lines: {id, cmd, ...} in, {id, ok, ...} out, and {event, ...} for things that happen by themselves.
// It has no judgement of its own: lib/desktop/session.mjs validates everything before it gets here.
// Written for the C# 5 compiler that Windows PowerShell uses.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Speech.Recognition;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Automation;
using System.Windows.Forms;

public static class DinosBridge
{
    static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 50 * 1024 * 1024 };
    static readonly object Out = new object();
    static readonly object Held = new object();
    static readonly Dictionary<ushort, DateTime> HeldKeys = new Dictionary<ushort, DateTime>();
    static readonly Dictionary<string, DateTime> HeldButtons = new Dictionary<string, DateTime>();
    static bool DryRun;                 // validate and track, but never send real input
    const int MaxHoldSeconds = 10;

    static void Send(object message)
    {
        lock (Out) { Console.Out.WriteLine(Json.Serialize(message)); Console.Out.Flush(); }
    }
    static Dictionary<string, object> D(params object[] pairs)
    {
        var d = new Dictionary<string, object>();
        for (int i = 0; i < pairs.Length; i += 2) d[(string)pairs[i]] = pairs[i + 1];
        return d;
    }
    static int Int(Dictionary<string, object> m, string key) { return Convert.ToInt32(m[key]); }
    static string Str(Dictionary<string, object> m, string key) { object v; return m.TryGetValue(key, out v) && v != null ? v.ToString() : ""; }
    static bool Bool(Dictionary<string, object> m, string key) { object v; return m.TryGetValue(key, out v) && v is bool && (bool)v; }

    public static void Run(bool dryRun)
    {
        DryRun = dryRun;
        // physical pixels everywhere: screenshots, window positions and the mouse share one coordinate space
        try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch (EntryPointNotFoundException) { SetProcessDPIAware(); }
        Console.InputEncoding = new System.Text.UTF8Encoding(false);
        Console.OutputEncoding = new System.Text.UTF8Encoding(false);
        var watchdog = new System.Threading.Timer(_ => ReleaseOld(), null, 1000, 1000);
        Send(D("event", "ready", "dryRun", DryRun));
        try
        {
            string line;
            while ((line = Console.In.ReadLine()) != null)
            {
                Dictionary<string, object> m;
                try { m = Json.Deserialize<Dictionary<string, object>>(line); } catch { continue; }
                object id; m.TryGetValue("id", out id);
                try
                {
                    var r = Handle(m);
                    r["id"] = id; r["ok"] = true;
                    Send(r);
                }
                catch (Exception e) { Send(D("id", id, "ok", false, "error", e.Message)); }
            }
        }
        finally
        {
            // Dinos ASW closed or crashed: nothing may stay pressed
            ReleaseAll();
            GiveBack();
            StopListening();
            foreach (var pid in new List<int>(Launched)) Kill(pid);
            watchdog.Dispose();
        }
    }

    static Dictionary<string, object> Handle(Dictionary<string, object> m)
    {
        switch (Str(m, "cmd"))
        {
            case "displays": return D("displays", Displays());
            case "capture": return Capture(Int(m, "display"), Int(m, "maxEdge"));
            case "foreground": return WindowInfo(GetForegroundWindow());
            case "at": return At(Int(m, "x"), Int(m, "y"));
            case "focused": return Focused();
            case "move": Move(Int(m, "x"), Int(m, "y")); return D();
            case "button": Button(Str(m, "button"), Bool(m, "down")); return D();
            case "scroll": Scroll(Int(m, "dx"), Int(m, "dy")); return D();
            case "key": Key((ushort)Int(m, "vk"), Bool(m, "down")); return D();
            case "text": Text(Str(m, "text")); return D();
            case "release": { int n = ReleaseAll(); GiveBack(); return D("released", n); }
            case "take": Take(Str(m, "window"), m.ContainsKey("still") ? Int(m, "still") : 0); return D();
            case "tap": return Tap(m, Int(m, "x"), Int(m, "y"), Str(m, "button"), Int(m, "count"));
            case "swipe": Swipe(m, Int(m, "x"), Int(m, "y"), Int(m, "toX"), Int(m, "toY"), Str(m, "button")); return D();
            case "wheel": Wheel(m, Int(m, "x"), Int(m, "y"), Int(m, "dx"), Int(m, "dy")); return D();
            case "chars": Named(m); Chars(Str(m, "text")); return D();
            case "tapkey": TapKeys(m); return D();
            case "launch": return Launch(Str(m, "exe"), Str(m, "cwd"));
            case "grab": return Grab(Str(m, "window"), Int(m, "maxEdge"));
            case "press": Press(m, Int(m, "ms")); return D();
            case "kill": Kill(Int(m, "pid")); return D();
            case "giveback": GiveBack(); return D();
            case "held": return D("keys", HeldCount());
            case "watch": Watch(Bool(m, "on")); return D();
            case "ignore": SetIgnore(m); return D();
            case "render": return Render(m);
            case "listen": Listen(Str(m, "wav")); return D();
            case "unlisten": StopListening(); return D();
            default: throw new ArgumentException("Unknown command.");
        }
    }

    // ---------- displays and screenshots ----------

    static List<object> Displays()
    {
        var list = new List<object>();
        var screens = Screen.AllScreens;
        for (int i = 0; i < screens.Length; i++)
        {
            var b = screens[i].Bounds;
            uint dpiX = 96, dpiY = 96;
            var p = new POINT { X = b.X + b.Width / 2, Y = b.Y + b.Height / 2 };
            try { GetDpiForMonitor(MonitorFromPoint(p, 2), 0, out dpiX, out dpiY); } catch (DllNotFoundException) { }
            list.Add(D("index", i, "x", b.X, "y", b.Y, "width", b.Width, "height", b.Height, "scale", Math.Round(dpiX / 96.0, 2), "primary", screens[i].Primary));
        }
        return list;
    }

    static Dictionary<string, object> Capture(int display, int maxEdge)
    {
        var screens = Screen.AllScreens;
        if (display < 0 || display >= screens.Length) throw new ArgumentException("There is no display " + display + ".");
        var b = screens[display].Bounds;
        using (var full = new Bitmap(b.Width, b.Height, PixelFormat.Format24bppRgb))
        {
            using (var g = Graphics.FromImage(full)) g.CopyFromScreen(b.X, b.Y, 0, 0, b.Size);
            var result = Encode(full, maxEdge);
            var front = WindowInfo(GetForegroundWindow());
            result["display"] = display;
            result["screen"] = D("x", b.X, "y", b.Y, "width", b.Width, "height", b.Height);
            result["foreground"] = front;
            return result;
        }
    }

    static Dictionary<string, object> Encode(Bitmap full, int maxEdge)
    {
        double ratio = Math.Min(1.0, (double)maxEdge / Math.Max(full.Width, full.Height));
        int w = Math.Max(1, (int)Math.Round(full.Width * ratio)), h = Math.Max(1, (int)Math.Round(full.Height * ratio));
        using (var small = new Bitmap(w, h, PixelFormat.Format24bppRgb))
        {
            using (var g = Graphics.FromImage(small))
            {
                g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                g.DrawImage(full, 0, 0, w, h);
            }
            using (var ms = new MemoryStream())
            {
                ImageCodecInfo jpeg = null;
                foreach (var c in ImageCodecInfo.GetImageEncoders()) if (c.MimeType == "image/jpeg") jpeg = c;
                var p = new EncoderParameters(1);
                p.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, 82L);
                small.Save(ms, jpeg, p);
                return D("width", w, "height", h, "mime", "image/jpeg", "data", Convert.ToBase64String(ms.ToArray()));
            }
        }
    }

    // Draws a picture from plain rectangles and words: the vision check, and the simulated desktop.
    static Dictionary<string, object> Render(Dictionary<string, object> m)
    {
        using (var image = new Bitmap(Int(m, "width"), Int(m, "height"), PixelFormat.Format24bppRgb))
        {
            using (var g = Graphics.FromImage(image))
            {
                g.Clear(Color.White);
                foreach (Dictionary<string, object> s in (System.Collections.ArrayList)m["shapes"])
                {
                    var r = new Rectangle(Int(s, "x"), Int(s, "y"), Int(s, "w"), Int(s, "h"));
                    using (var fill = new SolidBrush(ColorTranslator.FromHtml(Str(s, "fill")))) g.FillRectangle(fill, r);
                    var text = Str(s, "text");
                    if (text.Length > 0)
                        using (var font = new Font("Segoe UI", Int(s, "size"), GraphicsUnit.Pixel))
                        using (var ink = new SolidBrush(ColorTranslator.FromHtml(Str(s, "color"))))
                            g.DrawString(text, font, ink, r.X + 8, r.Y + 6);
                }
            }
            return Encode(image, 4096);
        }
    }

    // ---------- what is under the mouse and what has the keyboard ----------

    static Dictionary<string, object> WindowInfo(IntPtr window)
    {
        uint pid = 0;
        if (window != IntPtr.Zero) GetWindowThreadProcessId(window, out pid);
        var title = new System.Text.StringBuilder(200);
        if (window != IntPtr.Zero) GetWindowText(window, title, title.Capacity);
        string name = "";
        try { if (pid != 0) name = Process.GetProcessById((int)pid).ProcessName; } catch { }
        return D("window", window.ToInt64().ToString(), "pid", (int)pid, "process", name, "title", title.ToString());
    }

    static void Describe(Dictionary<string, object> into, Func<AutomationElement> find)
    {
        into["element"] = ""; into["password"] = false; into["known"] = false;
        // UI Automation can hang on a busy program: give it a second
        var worker = new Thread(() =>
        {
            try
            {
                var e = find();
                if (e == null) return;
                var name = e.Current.Name ?? "";
                into["element"] = name.Length > 120 ? name.Substring(0, 120) : name;
                into["password"] = e.Current.IsPassword;
                into["known"] = true;
            }
            catch { }
        });
        worker.IsBackground = true;
        worker.Start();
        worker.Join(1000);
    }

    static Dictionary<string, object> At(int x, int y)
    {
        var info = WindowInfo(GetAncestor(WindowFromPoint(new POINT { X = x, Y = y }), 2));
        var found = D();
        Describe(found, () => AutomationElement.FromPoint(new System.Windows.Point(x, y)));
        lock (found) foreach (var pair in new Dictionary<string, object>(found)) info[pair.Key] = pair.Value;
        return info;
    }

    static Dictionary<string, object> Focused()
    {
        var info = WindowInfo(GetForegroundWindow());
        var found = D();
        Describe(found, () => AutomationElement.FocusedElement);
        lock (found) foreach (var pair in new Dictionary<string, object>(found)) info[pair.Key] = pair.Value;
        return info;
    }

    // ---------- input ----------

    static void Inject(INPUT input)
    {
        if (DryRun) return;
        if (SendInput(1, new[] { input }, Marshal.SizeOf(typeof(INPUT))) != 1)
            throw new InvalidOperationException("Windows refused the input (a secure screen or a program running as administrator).");
    }
    static void Mouse(uint flags, int dx, int dy, int data)
    {
        var i = new INPUT { type = 0 };
        i.u.mi = new MOUSEINPUT { dx = dx, dy = dy, mouseData = unchecked((uint)data), dwFlags = flags };
        Inject(i);
    }

    static void Move(int x, int y)
    {
        var v = SystemInformation.VirtualScreen;
        if (!v.Contains(x, y)) throw new ArgumentException("That point is not on any display.");
        int nx = (int)Math.Ceiling((x - v.X) * 65535.0 / Math.Max(1, v.Width - 1));
        int ny = (int)Math.Ceiling((y - v.Y) * 65535.0 / Math.Max(1, v.Height - 1));
        Mouse(0x0001 | 0x8000 | 0x4000, nx, ny, 0);
        if (DryRun) return;
        POINT now;
        GetCursorPos(out now);
        if (Math.Abs(now.X - x) > 1 || Math.Abs(now.Y - y) > 1) SetCursorPos(x, y);
    }

    static void Button(string button, bool down)
    {
        uint flags;
        if (button == "left") flags = down ? 0x0002u : 0x0004u;
        else if (button == "right") flags = down ? 0x0008u : 0x0010u;
        else if (button == "middle") flags = down ? 0x0020u : 0x0040u;
        else throw new ArgumentException("Unknown mouse button.");
        Mouse(flags, 0, 0, 0);
        lock (Held) { if (down) HeldButtons[button] = DateTime.UtcNow; else HeldButtons.Remove(button); }
    }

    static void Scroll(int dx, int dy)
    {
        // dy > 0 scrolls down, dx > 0 scrolls right, in wheel notches
        if (dy != 0) Mouse(0x0800, 0, 0, -120 * dy);
        if (dx != 0) Mouse(0x1000, 0, 0, 120 * dx);
    }

    static bool Extended(ushort vk) { return (vk >= 0x21 && vk <= 0x2E) || vk == 0x5B || vk == 0x5C || vk == 0x5D; }

    static void Key(ushort vk, bool down)
    {
        if (vk < 8 || vk > 254) throw new ArgumentException("Unknown key.");
        var i = new INPUT { type = 1 };
        i.u.ki = new KEYBDINPUT { wVk = vk, wScan = (ushort)MapVirtualKey(vk, 0), dwFlags = (down ? 0u : 2u) | (Extended(vk) ? 1u : 0u) };
        Inject(i);
        lock (Held) { if (down) HeldKeys[vk] = DateTime.UtcNow; else HeldKeys.Remove(vk); }
    }

    static void Text(string text)
    {
        foreach (char c in text)
        {
            if (c == '\r') continue;
            if (c == '\n' || c == '\t') { ushort vk = c == '\n' ? (ushort)0x0D : (ushort)0x09; Key(vk, true); Key(vk, false); continue; }
            for (int up = 0; up < 2; up++)
            {
                var i = new INPUT { type = 1 };
                i.u.ki = new KEYBDINPUT { wScan = c, dwFlags = 4u | (up == 1 ? 2u : 0u) };
                Inject(i);
            }
            if (!DryRun) Thread.Sleep(4);
        }
    }

    static int HeldCount() { lock (Held) return HeldKeys.Count + HeldButtons.Count; }

    static int ReleaseAll() { return Release(DateTime.MaxValue); }
    static void ReleaseOld()
    {
        if (Release(DateTime.UtcNow.AddSeconds(-MaxHoldSeconds)) > 0) Send(D("event", "autoReleased"));
        if (taken && (DateTime.UtcNow - takenAt).TotalSeconds > 20) GiveBack();   // never keep the user waiting
    }
    static int Release(DateTime before)
    {
        var keys = new List<ushort>();
        var buttons = new List<string>();
        lock (Held)
        {
            foreach (var k in HeldKeys) if (k.Value <= before) keys.Add(k.Key);
            foreach (var b in HeldButtons) if (b.Value <= before) buttons.Add(b.Key);
        }
        foreach (var k in keys) try { Key(k, false); } catch { }
        foreach (var b in buttons) try { Button(b, false); } catch { }
        return keys.Count + buttons.Count;
    }

    // ---------- taking turns: Windows has one pointer and one keyboard focus ----------
    // For a moment Raptor takes them. What the user types or clicks meanwhile is held in memory and played back
    // into their own window straight after, so nothing is lost or lands in the wrong place.

    static bool taken;
    static volatile bool holding;
    static DateTime takenAt, lastTouch = DateTime.MinValue, lastPress = DateTime.MinValue;
    static POINT borrowedFrom;
    static IntPtr userWindow;
    static readonly List<INPUT> Waiting = new List<INPUT>();

    static bool Down(int vk) { return (GetAsyncKeyState(vk) & 0x8000) != 0; }

    static void Take(string window, int still)
    {
        if (DryRun) return;
        lock (Waiting)
        {
            if (!taken)
            {
                // slip into a gap: nothing pressed, and a short rest since the last key or movement
                // for the real mouse they must have been still for a while, or it isn't taken at all
                int rest = Math.Max(350, still);
                var until = DateTime.UtcNow.AddSeconds(still > 0 ? 8 : 4);
                while (DateTime.UtcNow < until)
                {
                    bool pressed = Down(1) || Down(2) || Down(0x10) || Down(0x11) || Down(0x12) || Down(0x5B);
                    if (!pressed && (DateTime.UtcNow - lastTouch).TotalMilliseconds > rest) break;
                    Monitor.Wait(Waiting, 40);
                }
                if (still > 0 && (DateTime.UtcNow - lastTouch).TotalMilliseconds <= rest) throw new InvalidOperationException("The user is using their mouse, so it was left alone. Try another way, or wait and try again.");
                if (Down(1) || Down(2)) throw new InvalidOperationException("The user is dragging something. Wait a few seconds and try again.");
                userWindow = GetForegroundWindow();
                GetCursorPos(out borrowedFrom);
                taken = holding = true;
                takenAt = DateTime.UtcNow;
            }
        }
        long handle;
        if (long.TryParse(window, out handle) && handle != 0 && IsWindow(new IntPtr(handle))) Focus(new IntPtr(handle));
    }

    static void GiveBack()
    {
        List<INPUT> later;
        lock (Waiting)
        {
            if (!taken) return;
            taken = false;
        }
        Thread.Sleep(60);   // let the program read where the click was
        SetCursorPos(borrowedFrom.X, borrowedFrom.Y);
        anchor = borrowedFrom;
        bool busy;
        lock (Waiting) busy = Waiting.Count > 0 || (DateTime.UtcNow - lastPress).TotalSeconds < 15 || (DateTime.UtcNow - lastTouch).TotalSeconds < 3;
        var front = GetForegroundWindow();
        // the Start menu and search close the moment they lose the keyboard, so they keep it
        if (busy && userWindow != front && IsWindow(userWindow) && ClassOf(front) != "Windows.UI.Core.CoreWindow") Focus(userWindow);
        lock (Waiting) { holding = false; later = new List<INPUT>(Waiting); Waiting.Clear(); }
        foreach (var input in later) try { Inject(input); } catch { }
    }

    static string ClassOf(IntPtr window)
    {
        var name = new System.Text.StringBuilder(100);
        GetClassName(window, name, name.Capacity);
        return name.ToString();
    }

    static void Focus(IntPtr window)
    {
        if (GetForegroundWindow() == window) return;
        if (IsIconic(window)) ShowWindow(window, 9);
        // Windows lets the thread that shares the front window's input queue hand the keyboard over
        uint ignored;
        uint front = GetWindowThreadProcessId(GetForegroundWindow(), out ignored), mine = GetCurrentThreadId();
        Mouse(0x0001, 0, 0, 0);
        bool attached = front != 0 && front != mine && AttachThreadInput(mine, front, true);
        BringWindowToTop(window);
        SetForegroundWindow(window);
        if (attached) AttachThreadInput(mine, front, false);
        Thread.Sleep(60);
    }

    // ---------- working behind the user's back: messages sent straight to a window ----------
    // Their pointer never moves and their keyboard stays theirs. Most programs take these; some ignore them,
    // which shows in the next screenshot.

    static IntPtr lastTarget;

    static IntPtr Target(Dictionary<string, object> m, int x, int y)
    {
        long handle;
        IntPtr window;
        if (long.TryParse(Str(m, "window"), out handle) && handle != 0)
        {
            // a named window (tests): the innermost child at that point
            window = new IntPtr(handle);
            while (true)
            {
                var p = new POINT { X = x, Y = y };
                ScreenToClient(window, ref p);
                var child = ChildWindowFromPointEx(window, p, 0x0001 | 0x0004);
                if (child == IntPtr.Zero || child == window) break;
                window = child;
            }
        }
        else window = WindowFromPoint(new POINT { X = x, Y = y });
        if (window == IntPtr.Zero) throw new InvalidOperationException("There is no window there.");
        return window;
    }
    static IntPtr At32(int x, int y) { return new IntPtr(unchecked((int)(((y & 0xFFFF) << 16) | (x & 0xFFFF)))); }
    static IntPtr Inside(IntPtr window, int x, int y)
    {
        var p = new POINT { X = x, Y = y };
        ScreenToClient(window, ref p);
        return At32(p.X, p.Y);
    }
    static void Post(IntPtr window, uint message, IntPtr w, IntPtr l)
    {
        if (DryRun) return;
        if (!PostMessage(window, message, w, l)) throw new InvalidOperationException("Windows refused the input (a program running as administrator).");
    }
    static uint ButtonDown(string button) { return button == "right" ? 0x0204u : button == "middle" ? 0x0207u : 0x0201u; }
    static int ButtonFlag(string button) { return button == "right" ? 2 : button == "middle" ? 0x10 : 1; }

    // a button, tick box, list entry or menu pressed through UI Automation; text boxes are left to the click
    static bool Press(int x, int y)
    {
        bool done = false;
        var worker = new Thread(() =>
        {
            try
            {
                var e = AutomationElement.FromPoint(new System.Windows.Point(x, y));
                for (int up = 0; e != null && up < 3 && !done; up++, e = TreeWalker.ControlViewWalker.GetParent(e))
                {
                    var type = e.Current.ControlType;
                    if (type == ControlType.Edit || type == ControlType.Document || type == ControlType.Window || type == ControlType.Pane) break;
                    object pattern;
                    if (e.TryGetCurrentPattern(InvokePattern.Pattern, out pattern)) { ((InvokePattern)pattern).Invoke(); done = true; }
                    else if (e.TryGetCurrentPattern(TogglePattern.Pattern, out pattern)) { ((TogglePattern)pattern).Toggle(); done = true; }
                    else if (e.TryGetCurrentPattern(SelectionItemPattern.Pattern, out pattern)) { ((SelectionItemPattern)pattern).Select(); done = true; }
                }
            }
            catch { }
        });
        worker.IsBackground = true;
        worker.Start();
        worker.Join(1500);
        return done;
    }

    static Dictionary<string, object> Tap(Dictionary<string, object> m, int x, int y, string button, int count)
    {
        var window = Target(m, x, y);
        lastTarget = window;
        if (!DryRun && button == "left" && count == 1 && Str(m, "window").Length == 0 && Press(x, y)) return D("how", "pressed");
        var at = Inside(window, x, y);
        Post(window, 0x0200, IntPtr.Zero, at);
        for (int i = 0; i < count; i++)
        {
            // the second of a pair is a double-click message
            Post(window, i % 2 == 1 ? ButtonDown(button) + 2 : ButtonDown(button), new IntPtr(ButtonFlag(button)), at);
            Thread.Sleep(30);
            Post(window, ButtonDown(button) + 1, IntPtr.Zero, at);
        }
        return D("how", "sent");
    }

    static void Swipe(Dictionary<string, object> m, int x, int y, int toX, int toY, string button)
    {
        var window = Target(m, x, y);
        lastTarget = window;
        var held = new IntPtr(ButtonFlag(button));
        // Many programs ask Windows whether the button is down instead of trusting the message. Sharing the
        // program's input state for the length of the drag lets the answer be yes, without touching the mouse.
        uint pid, mine = GetCurrentThreadId(), theirs = GetWindowThreadProcessId(window, out pid), front = GetWindowThreadProcessId(GetForegroundWindow(), out pid);
        bool shared = !DryRun && theirs != front && AttachThreadInput(mine, theirs, true);
        int vk = button == "right" ? 2 : button == "middle" ? 4 : 1;
        var keys = new byte[256];
        if (shared) { GetKeyboardState(keys); keys[vk] = 0x80; SetKeyboardState(keys); }
        try
        {
        Post(window, 0x0200, IntPtr.Zero, Inside(window, x, y));
        Post(window, ButtonDown(button), held, Inside(window, x, y));
        for (int i = 1; i <= 16; i++)
        {
            Thread.Sleep(15);
            Post(window, 0x0200, held, Inside(window, x + (toX - x) * i / 16, y + (toY - y) * i / 16));
        }
        Post(window, ButtonDown(button) + 1, IntPtr.Zero, Inside(window, toX, toY));
        Thread.Sleep(150);   // let the program work through it while the button still reads as down
        }
        finally
        {
            if (shared) { keys[vk] = 0; SetKeyboardState(keys); AttachThreadInput(mine, theirs, false); }
        }
    }

    static void Wheel(Dictionary<string, object> m, int x, int y, int dx, int dy)
    {
        var window = Target(m, x, y);
        // wheel messages carry screen coordinates, not the window's own
        if (dy != 0) Post(window, 0x020A, new IntPtr(unchecked((-120 * dy) << 16)), At32(x, y));
        if (dx != 0) Post(window, 0x020E, new IntPtr(unchecked((120 * dx) << 16)), At32(x, y));
    }

    // the box that has that program's own focus, or what was last clicked
    static IntPtr Typing()
    {
        if (lastTarget == IntPtr.Zero || !IsWindow(lastTarget)) throw new InvalidOperationException("Click in the box first.");
        uint pid;
        var info = new GUITHREADINFO();
        info.cbSize = Marshal.SizeOf(typeof(GUITHREADINFO));
        var window = lastTarget;
        if (GetGUIThreadInfo(GetWindowThreadProcessId(lastTarget, out pid), ref info) && info.focus != IntPtr.Zero && GetAncestor(info.focus, 2) == GetAncestor(lastTarget, 2)) window = info.focus;
        if (ClassOf(window).IndexOf("edit", StringComparison.OrdinalIgnoreCase) >= 0 && (GetWindowLong(window, -16) & 0x20) != 0)
            throw new InvalidOperationException("That is a password box. Ask the user to type it themselves.");
        return window;
    }
    static void TapKey(IntPtr window, ushort vk)
    {
        Post(window, 0x0100, new IntPtr(vk), KeyBits(vk, false));
        Post(window, 0x0101, new IntPtr(vk), KeyBits(vk, true));
    }
    static IntPtr KeyBits(ushort vk, bool up)
    {
        long bits = ((long)MapVirtualKey(vk, 0) << 16) | (Extended(vk) ? 1L << 24 : 0L) | 1L | (up ? 0xC0000000L : 0L);
        return new IntPtr(unchecked((int)bits));
    }
    static void Chars(string text)
    {
        var window = Typing();
        foreach (char c in text)
        {
            if (c == '\r') continue;
            if (c == '\n' || c == '\t') TapKey(window, c == '\n' ? (ushort)0x0D : (ushort)0x09);
            else Post(window, 0x0102, new IntPtr(c), new IntPtr(1));
            if (!DryRun) Thread.Sleep(4);
        }
    }
    static void TapKeys(Dictionary<string, object> m)
    {
        var window = Typing();
        foreach (var vk in (System.Collections.ArrayList)m["keys"]) TapKey(window, (ushort)Convert.ToInt32(vk));
    }

    // ---------- playtesting: a program of our own, kept off the screen ----------

    static readonly List<int> Launched = new List<int>();

    static void Named(Dictionary<string, object> m)
    {
        long handle;
        if (long.TryParse(Str(m, "window"), out handle) && handle != 0) lastTarget = new IntPtr(handle);
    }

    static IntPtr WindowOf(int pid)
    {
        IntPtr best = IntPtr.Zero;
        long area = 0;
        EnumWindows((h, l) =>
        {
            uint owner;
            GetWindowThreadProcessId(h, out owner);
            RECT r;
            if (owner == pid && IsWindowVisible(h) && GetWindowRect(h, out r))
            {
                long a = (long)(r.Right - r.Left) * (r.Bottom - r.Top);
                if (a > area) { area = a; best = h; }
            }
            return true;
        }, IntPtr.Zero);
        return best;
    }

    static Dictionary<string, object> Launch(string exe, string cwd)
    {
        var start = new STARTUPINFO();
        start.cb = Marshal.SizeOf(typeof(STARTUPINFO));
        // shown without taking the keyboard, and far off the screen if the program lets Windows place it
        start.flags = 0x1 | 0x4;
        start.show = 4;
        start.x = -20000;
        start.y = 0;
        PROCESS_INFORMATION made;
        var before = GetForegroundWindow();
        if (!CreateProcess(exe, null, IntPtr.Zero, IntPtr.Zero, false, 0, IntPtr.Zero, cwd, ref start, out made))
            throw new InvalidOperationException("Windows couldn't start it (error " + Marshal.GetLastWin32Error() + ").");
        CloseHandle(made.thread);
        CloseHandle(made.process);
        int pid = made.pid;
        Launched.Add(pid);
        IntPtr window = IntPtr.Zero;
        var until = DateTime.UtcNow.AddSeconds(10);
        var settled = DateTime.MaxValue;
        while (DateTime.UtcNow < until && DateTime.UtcNow < settled)
        {
            var found = WindowOf(pid);
            if (found != IntPtr.Zero)
            {
                if (window == IntPtr.Zero) settled = DateTime.UtcNow.AddMilliseconds(700);
                window = found;
                Hide(window);
                if (GetForegroundWindow() == window && before != window && IsWindow(before)) Focus(before);
            }
            Thread.Sleep(10);
        }
        if (window == IntPtr.Zero)
        {
            Kill(pid);
            throw new InvalidOperationException("The program opened no window (it closed by itself, or it is a console program).");
        }
        return D("pid", pid, "window", window.ToInt64().ToString());
    }

    // On the screen, so Windows still has it draw itself, but fully see-through, click-through and at the bottom.
    // (A window moved off the screen is never painted, so there would be nothing to look at.)
    static void Hide(IntPtr window)
    {
        int ex = GetWindowLong(window, -20);
        int want = ex | 0x80000 | 0x20 | 0x08000000;   // layered, click-through, never activated
        if (ex != want) SetWindowLong(window, -20, want);
        SetLayeredWindowAttributes(window, 0, 0, 2);
        var v = SystemInformation.VirtualScreen;
        RECT r;
        GetWindowRect(window, out r);
        if (r.Right <= v.Left || r.Left >= v.Right || r.Bottom <= v.Top || r.Top >= v.Bottom)
            SetWindowPos(window, new IntPtr(1), 0, 0, 0, 0, 0x1 | 0x10);
        else SetWindowPos(window, new IntPtr(1), 0, 0, 0, 0, 0x1 | 0x2 | 0x10);
    }

    static Dictionary<string, object> Grab(string handle, int maxEdge)
    {
        var window = new IntPtr(long.Parse(handle));
        if (!IsWindow(window)) throw new InvalidOperationException("The game's window has closed: it quit or crashed.");
        RECT r;
        GetWindowRect(window, out r);
        int w = Math.Max(1, r.Right - r.Left), h = Math.Max(1, r.Bottom - r.Top);
        using (var full = new Bitmap(w, h, PixelFormat.Format24bppRgb))
        {
            using (var g = Graphics.FromImage(full))
            {
                var dc = g.GetHdc();
                PrintWindow(window, dc, 2);
                g.ReleaseHdc(dc);
            }
            // one colour below the title bar: nothing drawn, or a picture Windows couldn't copy
            bool blank = true;
            var first = full.GetPixel(w / 2, h / 2);
            for (int i = 1; i < 12 && blank; i++)
                for (int j = 3; j < 12; j++)
                    if (full.GetPixel(w * i / 12, h * j / 12) != first) { blank = false; break; }
            var result = Encode(full, maxEdge);
            result["screen"] = D("x", r.Left, "y", r.Top, "width", w, "height", h);
            result["blank"] = blank;
            return result;
        }
    }

    // keys held down together for a while, as a player would
    static void Press(Dictionary<string, object> m, int ms)
    {
        Named(m);
        var window = Typing();
        var vks = new List<ushort>();
        foreach (var k in (System.Collections.ArrayList)m["keys"]) vks.Add((ushort)Convert.ToInt32(k));
        uint pid, mine = GetCurrentThreadId(), theirs = GetWindowThreadProcessId(window, out pid);
        bool shared = !DryRun && AttachThreadInput(mine, theirs, true);
        var keys = new byte[256];
        if (shared) { GetKeyboardState(keys); foreach (var vk in vks) keys[vk] = 0x80; SetKeyboardState(keys); }
        try
        {
            foreach (var vk in vks) Post(window, 0x0100, new IntPtr(vk), KeyBits(vk, false));
            Thread.Sleep(Math.Max(30, Math.Min(5000, ms)));
            foreach (var vk in vks) Post(window, 0x0101, new IntPtr(vk), KeyBits(vk, true));
        }
        finally
        {
            if (shared) { foreach (var vk in vks) keys[vk] = 0; SetKeyboardState(keys); AttachThreadInput(mine, theirs, false); }
        }
    }

    // only programs started here can be ended here
    static void Kill(int pid)
    {
        if (!Launched.Remove(pid)) return;
        try { Process.GetProcessById(pid).Kill(); } catch { }
    }

    // ---------- noticing the user's own mouse and keyboard ----------

    static Thread hookThread;
    static ApplicationContext hookContext;
    static SynchronizationContext hookSync;
    static HookProc mouseProc, keyProc;
    static readonly List<Rectangle> Ignore = new List<Rectangle>();
    static POINT anchor;
    static DateTime lastUser = DateTime.MinValue;

    static void SetIgnore(Dictionary<string, object> m)
    {
        lock (Ignore)
        {
            Ignore.Clear();
            foreach (Dictionary<string, object> r in (System.Collections.ArrayList)m["rects"])
                Ignore.Add(new Rectangle(Int(r, "x"), Int(r, "y"), Int(r, "width"), Int(r, "height")));
        }
    }

    static void User(string kind)
    {
        if (kind == "mouse" && (DateTime.UtcNow - lastUser).TotalMilliseconds < 300) return;
        lastUser = DateTime.UtcNow;
        ThreadPool.QueueUserWorkItem(_ => Send(D("event", "user", "kind", kind)));
    }

    static void Watch(bool on)
    {
        if (on && hookThread == null)
        {
            var ready = new ManualResetEvent(false);
            hookThread = new Thread(() =>
            {
                hookContext = new ApplicationContext();
                var pump = new Control();
                pump.CreateControl();
                hookSync = new WindowsFormsSynchronizationContext();
                GetCursorPos(out anchor);
                mouseProc = (code, w, l) =>
                {
                    if (code >= 0)
                    {
                        var s = (MSLLHOOKSTRUCT)Marshal.PtrToStructure(l, typeof(MSLLHOOKSTRUCT));
                        bool injected = (s.flags & 1) != 0;
                        bool ignored = false;
                        lock (Ignore) foreach (var r in Ignore) if (r.Contains(s.pt.X, s.pt.Y)) ignored = true;
                        if (!injected)
                        {
                            lastTouch = DateTime.UtcNow;
                            int message = w.ToInt32();
                            if (message != 0x0200) lastPress = lastTouch;
                            if (holding)
                            {
                                uint flag = message == 0x0201 ? 2u : message == 0x0202 ? 4u : message == 0x0204 ? 8u : message == 0x0205 ? 0x10u : message == 0x0207 ? 0x20u : message == 0x0208 ? 0x40u : message == 0x020A ? 0x800u : 0u;
                                if (flag != 0)
                                {
                                    var held = new INPUT { type = 0 };
                                    held.u.mi = new MOUSEINPUT { dwFlags = flag, mouseData = flag == 0x800u ? unchecked((uint)(short)(s.mouseData >> 16)) : 0u };
                                    lock (Waiting) Waiting.Add(held);
                                }
                                return (IntPtr)1;
                            }
                        }
                        if (injected || ignored) anchor = s.pt;
                        else if (w.ToInt32() != 0x0200) User("click");
                        else if (Math.Abs(s.pt.X - anchor.X) + Math.Abs(s.pt.Y - anchor.Y) > 40) { anchor = s.pt; User("mouse"); }
                    }
                    return CallNextHookEx(IntPtr.Zero, code, w, l);
                };
                keyProc = (code, w, l) =>
                {
                    if (code >= 0)
                    {
                        var s = (KBDLLHOOKSTRUCT)Marshal.PtrToStructure(l, typeof(KBDLLHOOKSTRUCT));
                        // only that a key was pressed, and whether it was Esc: never which key
                        bool down = w.ToInt32() == 0x0100 || w.ToInt32() == 0x0104;
                        if ((s.flags & 0x10) == 0)
                        {
                            lastTouch = lastPress = DateTime.UtcNow;
                            if (down) User(s.vkCode == 0x1B ? "escape" : "key");
                            // Ctrl and Alt go through, and Q with them: that is how the user stops everything
                            bool stopKey = (s.vkCode >= 0xA2 && s.vkCode <= 0xA5) || (s.vkCode == 0x51 && Down(0x11) && Down(0x12));
                            if (holding && !stopKey)
                            {
                                var held = new INPUT { type = 1 };
                                held.u.ki = new KEYBDINPUT { wVk = (ushort)s.vkCode, wScan = (ushort)s.scanCode, dwFlags = (down ? 0u : 2u) | (s.flags & 1u) };
                                lock (Waiting) Waiting.Add(held);
                                return (IntPtr)1;
                            }
                        }
                    }
                    return CallNextHookEx(IntPtr.Zero, code, w, l);
                };
                var module = GetModuleHandle(null);
                var mouse = SetWindowsHookEx(14, mouseProc, module, 0);
                var keyboard = SetWindowsHookEx(13, keyProc, module, 0);
                ready.Set();
                Application.Run(hookContext);
                UnhookWindowsHookEx(mouse);
                UnhookWindowsHookEx(keyboard);
            });
            hookThread.IsBackground = true;
            hookThread.SetApartmentState(ApartmentState.STA);
            hookThread.Start();
            ready.WaitOne(3000);
        }
        else if (!on && hookThread != null)
        {
            var context = hookContext;
            hookSync.Post(_ => context.ExitThread(), null);
            hookThread.Join(1000);
            hookThread = null;
        }
    }

    // ---------- speech (Windows' own recogniser: the sound never leaves the PC) ----------

    static SpeechRecognitionEngine recogniser;

    static void Listen(string wav)
    {
        StopListening();
        if (SpeechRecognitionEngine.InstalledRecognizers().Count == 0)
            throw new InvalidOperationException("Windows has no speech recognition installed. Add a speech language in Windows Settings > Time & language > Speech.");
        var engine = new SpeechRecognitionEngine(SpeechRecognitionEngine.InstalledRecognizers()[0]);
        // the control words get their own small grammar, so they're heard reliably
        var commands = new GrammarBuilder(new Choices("stop", "stop stop", "cancel", "pause", "resume", "continue", "mute", "stop listening", "stop everything"));
        commands.Culture = engine.RecognizerInfo.Culture;
        engine.LoadGrammar(new Grammar(commands) { Name = "command" });
        engine.LoadGrammar(new DictationGrammar { Name = "dictation" });
        // wait out short pauses, so a sentence isn't cut off halfway
        engine.EndSilenceTimeout = TimeSpan.FromSeconds(1.2);
        engine.EndSilenceTimeoutAmbiguous = TimeSpan.FromSeconds(1.6);
        try { if (wav.Length > 0) engine.SetInputToWaveFile(wav); else engine.SetInputToDefaultAudioDevice(); }
        catch (Exception e) { engine.Dispose(); throw new InvalidOperationException("No microphone is available: " + e.Message); }
        engine.SpeechDetected += (s, e) => Send(D("event", "hearing"));
        engine.SpeechRecognized += (s, e) => Send(D("event", "speech", "text", e.Result.Text, "confidence", Math.Round((double)e.Result.Confidence, 3), "command", e.Result.Grammar.Name == "command"));
        engine.SpeechRecognitionRejected += (s, e) => Send(D("event", "unheard"));
        engine.RecognizeCompleted += (s, e) => Send(D("event", "listenEnded", "error", e.Error == null ? "" : e.Error.Message));
        engine.RecognizeAsync(RecognizeMode.Multiple);
        recogniser = engine;
    }

    static void StopListening()
    {
        var engine = recogniser;
        recogniser = null;
        if (engine == null) return;
        try { engine.RecognizeAsyncCancel(); } catch { }
        engine.Dispose();   // lets go of the microphone
    }

    // ---------- Windows ----------

    [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
    [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr extra; }
    [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr extra; }
    [StructLayout(LayoutKind.Explicit)] struct INPUTUNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
    [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public INPUTUNION u; }
    [StructLayout(LayoutKind.Sequential)] struct MSLLHOOKSTRUCT { public POINT pt; public uint mouseData; public uint flags; public uint time; public IntPtr extra; }
    [StructLayout(LayoutKind.Sequential)] struct KBDLLHOOKSTRUCT { public uint vkCode; public uint scanCode; public uint flags; public uint time; public IntPtr extra; }
    [StructLayout(LayoutKind.Sequential)] struct GUITHREADINFO { public int cbSize; public int flags; public IntPtr active, focus, capture, menu, move, caret; public int left, top, right, bottom; }
    [DllImport("user32.dll")] static extern bool GetKeyboardState(byte[] keys);
    [DllImport("user32.dll")] static extern bool SetKeyboardState(byte[] keys);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr window, uint message, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] static extern bool ScreenToClient(IntPtr window, ref POINT p);
    [DllImport("user32.dll")] static extern IntPtr ChildWindowFromPointEx(IntPtr window, POINT p, uint flags);
    [DllImport("user32.dll")] static extern bool GetGUIThreadInfo(uint thread, ref GUITHREADINFO info);
    [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr window, int index);
    [DllImport("user32.dll")] static extern int SetWindowLong(IntPtr window, int index, int value);
    [DllImport("user32.dll")] static extern bool SetLayeredWindowAttributes(IntPtr window, uint color, byte alpha, uint flags);
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct STARTUPINFO { public int cb; public string reserved, desktop, title; public int x, y, width, height, columns, rows, fill, flags; public short show, reserved2; public IntPtr reserved3, input, output, error; }
    [StructLayout(LayoutKind.Sequential)] struct PROCESS_INFORMATION { public IntPtr process, thread; public int pid, tid; }
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool CreateProcess(string app, string line, IntPtr process, IntPtr thread, bool inherit, uint flags, IntPtr environment, string cwd, ref STARTUPINFO start, out PROCESS_INFORMATION made);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
    delegate bool EnumProc(IntPtr window, IntPtr l);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc each, IntPtr l);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr window, out RECT r);
    [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr window, IntPtr dc, uint flags);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int w, int h, uint flags);
    delegate IntPtr HookProc(int code, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr value);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] static extern uint SendInput(uint count, INPUT[] inputs, int size);
    [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
    [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] static extern uint MapVirtualKey(uint code, uint type);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr window);
    [DllImport("user32.dll")] static extern bool AttachThreadInput(uint from, uint to, bool attach);
    [DllImport("user32.dll")] static extern bool IsWindow(IntPtr window);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr window);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr window, int command);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, System.Text.StringBuilder name, int max);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr window, uint flags);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr window, System.Text.StringBuilder text, int max);
    [DllImport("user32.dll")] static extern IntPtr MonitorFromPoint(POINT p, uint flags);
    [DllImport("shcore.dll")] static extern int GetDpiForMonitor(IntPtr monitor, int type, out uint x, out uint y);
    [DllImport("user32.dll")] static extern IntPtr SetWindowsHookEx(int id, HookProc proc, IntPtr module, uint thread);
    [DllImport("user32.dll")] static extern bool UnhookWindowsHookEx(IntPtr hook);
    [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr hook, int code, IntPtr wParam, IntPtr lParam);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr GetModuleHandle(string name);
}
