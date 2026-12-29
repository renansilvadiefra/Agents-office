using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Automation;

public class FreefallNativeBridge {
    [StructLayout(LayoutKind.Sequential)]
    public struct POINT { public int X; public int Y; }

    [StructLayout(LayoutKind.Sequential)]
    public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }

    [StructLayout(LayoutKind.Sequential)]
    struct MOUSEINPUT {
        public int dx;
        public int dy;
        public uint mouseData;
        public uint dwFlags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct KEYBDINPUT {
        public ushort wVk;
        public ushort wScan;
        public uint dwFlags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Explicit)]
    struct InputUnion {
        [FieldOffset(0)] public MOUSEINPUT mi;
        [FieldOffset(0)] public KEYBDINPUT ki;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct INPUT {
        public uint type;
        public InputUnion u;
    }

    delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("shcore.dll")] static extern int SetProcessDpiAwareness(int value);
    [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT lpPoint);
    [DllImport("user32.dll")] static extern bool SetCursorPos(int X, int Y);
    [DllImport("user32.dll")] static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr hWnd);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hWnd);
    [DllImport("user32.dll")] static extern bool IsWindow(IntPtr hWnd);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr hWnd, StringBuilder strText, int maxCount);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowTextLength(IntPtr hWnd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumWindowsProc enumProc, IntPtr lParam);
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int vKey);
    [DllImport("user32.dll")] static extern int GetSystemMetrics(int nIndex);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
    [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT Point);
    [DllImport("user32.dll")] static extern bool ScreenToClient(IntPtr hWnd, ref POINT lpPoint);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindowEx(IntPtr parentHandle, IntPtr childAfter, string className, string windowTitle);

    const uint INPUT_MOUSE = 0;
    const uint INPUT_KEYBOARD = 1;
    const uint KEYEVENTF_EXTENDEDKEY = 0x0001;
    const uint KEYEVENTF_KEYUP = 0x0002;
    const uint KEYEVENTF_UNICODE = 0x0004;

    const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
    const uint MOUSEEVENTF_LEFTUP = 0x0004;
    const uint MOUSEEVENTF_RIGHTDOWN = 0x0008;
    const uint MOUSEEVENTF_RIGHTUP = 0x0010;
    const uint MOUSEEVENTF_WHEEL = 0x0800;
    const uint MOUSEEVENTF_HWHEEL = 0x1000;

    const uint WM_KEYDOWN = 0x0100;
    const uint WM_KEYUP = 0x0101;
    const uint WM_CHAR = 0x0102;
    const uint WM_LBUTTONDOWN = 0x0201;
    const uint WM_LBUTTONUP = 0x0202;
    const uint WM_MOUSEWHEEL = 0x020A;

    static IntPtr lastExternalHwnd = IntPtr.Zero;

    public static void InitDpi() {
        try { SetProcessDpiAwareness(2); } catch { try { SetProcessDPIAware(); } catch {} }
    }

    static string FoldAccents(string input) {
        if (string.IsNullOrEmpty(input)) return "";
        string norm = input.Normalize(NormalizationForm.FormD);
        var sb = new StringBuilder(norm.Length);
        foreach (char c in norm) {
            if (CharUnicodeInfo.GetUnicodeCategory(c) != UnicodeCategory.NonSpacingMark) {
                sb.Append(char.ToLowerInvariant(c));
            }
        }
        return sb.ToString();
    }

    public static string GetTitle(IntPtr hWnd) {
        if (hWnd == IntPtr.Zero) return "";
        int len = GetWindowTextLength(hWnd);
        if (len <= 0) return "";
        var sb = new StringBuilder(len + 2);
        GetWindowText(hWnd, sb, sb.Capacity);
        return sb.ToString();
    }

    static string GetClass(IntPtr hWnd) {
        var sb = new StringBuilder(128);
        GetClassName(hWnd, sb, sb.Capacity);
        return sb.ToString();
    }

    static bool IsAssistantOrShellWindow(IntPtr hWnd, string title) {
        if (string.IsNullOrWhiteSpace(title)) return true;
        string low = title.ToLowerInvariant();
        if (low.Contains("diefrabot") || low.Contains("freefalloverlay") || low == "program manager" || low == "configurações" && GetClass(hWnd) == "ApplicationFrameWindow" && !IsWindowVisible(hWnd)) return true;
        string cls = GetClass(hWnd);
        if (cls == "Shell_TrayWnd" || cls == "Shell_SecondaryTrayWnd" || cls == "Progman" || cls == "WorkerW") return true;
        return false;
    }

    public static void TrackForegroundIfExternal() {
        IntPtr fg = GetForegroundWindow();
        if (fg == IntPtr.Zero || !IsWindowVisible(fg)) return;
        string t = GetTitle(fg).Trim();
        if (!IsAssistantOrShellWindow(fg, t)) {
            lastExternalHwnd = fg;
        }
    }

    public static List<Dictionary<string, object>> ListExternalWindows() {
        TrackForegroundIfExternal();
        var list = new List<Dictionary<string, object>>();
        EnumWindows((hWnd, lParam) => {
            if (!IsWindowVisible(hWnd)) return true;
            string title = GetTitle(hWnd).Trim();
            if (IsAssistantOrShellWindow(hWnd, title)) return true;
            RECT rc;
            if (!GetWindowRect(hWnd, out rc)) return true;
            int w = rc.Right - rc.Left;
            int h = rc.Bottom - rc.Top;
            if (w < 80 || h < 60) return true;
            var item = new Dictionary<string, object>();
            item["hwnd"] = hWnd.ToInt64();
            item["title"] = title;
            var rectMap = new Dictionary<string, object>();
            rectMap["left"] = rc.Left;
            rectMap["top"] = rc.Top;
            rectMap["right"] = rc.Right;
            rectMap["bottom"] = rc.Bottom;
            item["rect"] = rectMap;
            list.Add(item);
            return list.Count < 25;
        }, IntPtr.Zero);
        return list;
    }

    public static IntPtr ResolveTargetWindow(string titleHint) {
        TrackForegroundIfExternal();
        var wins = ListExternalWindows();

        if (!string.IsNullOrWhiteSpace(titleHint)) {
            string q = FoldAccents(titleHint);
            foreach (var w in wins) {
                if (FoldAccents(w["title"].ToString()).Contains(q)) {
                    IntPtr found = new IntPtr(Convert.ToInt64(w["hwnd"]));
                    lastExternalHwnd = found;
                    return found;
                }
            }
        }

        if (lastExternalHwnd != IntPtr.Zero && IsWindow(lastExternalHwnd) && IsWindowVisible(lastExternalHwnd) && !IsIconic(lastExternalHwnd)) {
            string t = GetTitle(lastExternalHwnd).Trim();
            if (!IsAssistantOrShellWindow(lastExternalHwnd, t)) {
                return lastExternalHwnd;
            }
        }

        if (wins.Count > 0) {
            IntPtr top = new IntPtr(Convert.ToInt64(wins[0]["hwnd"]));
            lastExternalHwnd = top;
            return top;
        }
        return IntPtr.Zero;
    }

    public static bool ForceFocusWindow(IntPtr targetHwnd) {
        if (targetHwnd == IntPtr.Zero || !IsWindow(targetHwnd)) return false;
        if (IsIconic(targetHwnd)) {
            ShowWindow(targetHwnd, 9);
            Thread.Sleep(70);
        }
        IntPtr fg = GetForegroundWindow();
        if (fg == targetHwnd) return true;

        uint dummy;
        uint fgThread = fg != IntPtr.Zero ? GetWindowThreadProcessId(fg, out dummy) : 0;
        uint targetThread = GetWindowThreadProcessId(targetHwnd, out dummy);
        uint curThread = GetCurrentThreadId();

        bool attachedFg = false;
        bool attachedTarget = false;
        try {
            if (fgThread != 0 && fgThread != curThread) attachedFg = AttachThreadInput(curThread, fgThread, true);
            if (targetThread != 0 && targetThread != curThread) attachedTarget = AttachThreadInput(curThread, targetThread, true);

            SendVk(0x12, false);
            SendVk(0x12, true);

            BringWindowToTop(targetHwnd);
            SetForegroundWindow(targetHwnd);
        } finally {
            if (attachedTarget) AttachThreadInput(curThread, targetThread, false);
            if (attachedFg) AttachThreadInput(curThread, fgThread, false);
        }
        Thread.Sleep(55);
        lastExternalHwnd = targetHwnd;
        return GetForegroundWindow() == targetHwnd;
    }

    static void SendMouse(uint flags, uint data = 0) {
        var arr = new INPUT[1];
        arr[0].type = INPUT_MOUSE;
        arr[0].u.mi.dwFlags = flags;
        arr[0].u.mi.mouseData = data;
        SendInput(1, arr, Marshal.SizeOf(typeof(INPUT)));
    }

    static bool IsExtendedVk(ushort vk) {
        return vk == 0x21 || vk == 0x22 || vk == 0x23 || vk == 0x24 ||
               vk == 0x25 || vk == 0x26 || vk == 0x27 || vk == 0x28 ||
               vk == 0x2D || vk == 0x2E || vk == 0x5B || vk == 0x5C;
    }

    public static void SendVk(ushort vk, bool up) {
        var arr = new INPUT[1];
        arr[0].type = INPUT_KEYBOARD;
        arr[0].u.ki.wVk = vk;
        uint flags = up ? KEYEVENTF_KEYUP : 0;
        if (IsExtendedVk(vk)) flags |= KEYEVENTF_EXTENDEDKEY;
        arr[0].u.ki.dwFlags = flags;
        SendInput(1, arr, Marshal.SizeOf(typeof(INPUT)));
    }

    static void SendUnicodeChar(char ch) {
        var arr = new INPUT[2];
        arr[0].type = INPUT_KEYBOARD;
        arr[0].u.ki.wScan = (ushort)ch;
        arr[0].u.ki.dwFlags = KEYEVENTF_UNICODE;
        arr[1].type = INPUT_KEYBOARD;
        arr[1].u.ki.wScan = (ushort)ch;
        arr[1].u.ki.dwFlags = KEYEVENTF_UNICODE | KEYEVENTF_KEYUP;
        SendInput(2, arr, Marshal.SizeOf(typeof(INPUT)));
    }

    public static void ReleaseModifiers() {
        ushort[] mods = new ushort[] { 0x10, 0x11, 0x12, 0x5B, 0xA0, 0xA2, 0xA4 };
        foreach (var vk in mods) SendVk(vk, true);
    }

    public static bool IsEscDown() {
        return (GetAsyncKeyState(0x1B) & 0x8001) != 0;
    }

    public static void TriggerWinHVoiceTyping() {
        try {
            SendVk(0x5B, false); // VK_LWIN down
            Thread.Sleep(20);
            SendVk(0x48, false); // 'H' down
            Thread.Sleep(25);
            SendVk(0x48, true);  // 'H' up
        } finally {
            SendVk(0x5B, true);  // VK_LWIN up
        }
    }

    static ushort ResolveVk(string tok) {
        string t = tok.Trim().ToLowerInvariant();
        switch (t) {
            case "ctrl": case "control": return 0x11;
            case "shift": return 0x10;
            case "alt": case "option": case "menu": return 0x12;
            case "win": case "cmd": case "meta": return 0x5B;
            case "enter": case "return": return 0x0D;
            case "tab": return 0x09;
            case "esc": case "escape": return 0x1B;
            case "space": return 0x20;
            case "backspace": return 0x08;
            case "delete": case "del": return 0x2E;
            case "home": return 0x24;
            case "end": return 0x23;
            case "pageup": case "pgup": return 0x21;
            case "pagedown": case "pgdn": return 0x22;
            case "left": return 0x25;
            case "up": return 0x26;
            case "right": return 0x27;
            case "down": return 0x28;
            case "plus": case "=": case "+": return 0xBB;
            case "minus": case "-": return 0xBD;
            case "f1": return 0x70; case "f2": return 0x71; case "f3": return 0x72; case "f4": return 0x73;
            case "f5": return 0x74; case "f6": return 0x75; case "f7": return 0x76; case "f8": return 0x77;
            case "f9": return 0x78; case "f10": return 0x79; case "f11": return 0x7A; case "f12": return 0x7B;
        }
        if (t.Length == 1 && char.IsLetterOrDigit(t[0])) {
            return (ushort)char.ToUpperInvariant(t[0]);
        }
        throw new ArgumentException("Atalho desconhecido: " + tok);
    }

    /**
     * Walks the target window via UIAutomation ControlViewWalker (BFS) — works reliably on
     * Chrome, Edge, Google Sheets, Windows 11 Notepad, Terminal, Explorer, and Electron!
     */
    public static List<Dictionary<string, object>> InspectUiaElements(IntPtr hwnd, int maxItems) {
        var results = new List<Dictionary<string, object>>();
        if (hwnd == IntPtr.Zero || !IsWindow(hwnd)) return results;
        try {
            var root = AutomationElement.FromHandle(hwnd);
            if (root == null) return results;
            var walker = TreeWalker.ControlViewWalker;
            var queue = new Queue<AutomationElement>();
            queue.Enqueue(root);
            int visited = 0;

            while (queue.Count > 0 && visited < 320 && results.Count < maxItems) {
                var cur = queue.Dequeue();
                visited++;
                try {
                    if (visited > 1) {
                        var ct = cur.Current.ControlType;
                        string role = ct.ProgrammaticName.Replace("ControlType.", "");
                        bool isInteractive =
                            role == "Button" || role == "SplitButton" || role == "TabItem" ||
                            role == "Hyperlink" || role == "MenuItem" || role == "Edit" ||
                            role == "Document" || role == "ComboBox" || role == "CheckBox" ||
                            role == "ListItem";

                        if (isInteractive && !cur.Current.IsOffscreen) {
                            var r = cur.Current.BoundingRectangle;
                            if (!double.IsInfinity(r.Width) && !double.IsNaN(r.Width) && r.Width >= 8 && r.Height >= 8) {
                                string name = (cur.Current.Name ?? "").Trim();
                                if (!string.IsNullOrEmpty(name) || role == "Edit" || role == "Document") {
                                    var item = new Dictionary<string, object>();
                                    item["name"] = name.Length > 75 ? name.Substring(0, 75) : name;
                                    item["role"] = role;
                                    item["x"] = (int)Math.Round(r.Left + r.Width / 2.0);
                                    item["y"] = (int)Math.Round(r.Top + r.Height / 2.0);
                                    item["width"] = (int)Math.Round(r.Width);
                                    item["height"] = (int)Math.Round(r.Height);
                                    results.Add(item);
                                }
                            }
                        }
                    }

                    var child = walker.GetFirstChild(cur);
                    int childCount = 0;
                    while (child != null && queue.Count < 420 && childCount < 45) {
                        queue.Enqueue(child);
                        child = walker.GetNextSibling(child);
                        childCount++;
                    }
                } catch {}
            }
        } catch {}
        return results;
    }

    static AutomationElement FindLiveAutomationElementByName(IntPtr hwnd, string query) {
        if (hwnd == IntPtr.Zero || string.IsNullOrWhiteSpace(query)) return null;
        string q = FoldAccents(query);
        try {
            var root = AutomationElement.FromHandle(hwnd);
            if (root == null) return null;
            var walker = TreeWalker.ControlViewWalker;
            var queue = new Queue<AutomationElement>();
            queue.Enqueue(root);
            int visited = 0;
            AutomationElement partialMatch = null;

            while (queue.Count > 0 && visited < 360) {
                var cur = queue.Dequeue();
                visited++;
                try {
                    string n = (cur.Current.Name ?? "").Trim();
                    if (!string.IsNullOrEmpty(n) && !cur.Current.IsOffscreen) {
                        string fn = FoldAccents(n);
                        if (fn == q) return cur;
                        if (partialMatch == null && (fn.Contains(q) || (q.Length >= 4 && fn.Length >= 3 && q.Contains(fn)))) {
                            partialMatch = cur;
                        }
                    }
                    var child = walker.GetFirstChild(cur);
                    int c = 0;
                    while (child != null && queue.Count < 450 && c < 45) {
                        queue.Enqueue(child);
                        child = walker.GetNextSibling(child);
                        c++;
                    }
                } catch {}
            }
            return partialMatch;
        } catch {
            return null;
        }
    }

    public static Dictionary<string, object> Observe(string hint, bool includeElements) {
        POINT pt;
        GetCursorPos(out pt);
        bool esc = IsEscDown();
        var wins = ListExternalWindows();
        IntPtr target = ResolveTargetWindow(hint);
        RECT rc = new RECT();
        if (target != IntPtr.Zero) GetWindowRect(target, out rc);

        var res = new Dictionary<string, object>();
        res["cursorX"] = pt.X;
        res["cursorY"] = pt.Y;
        res["virtualLeft"] = GetSystemMetrics(76);
        res["virtualTop"] = GetSystemMetrics(77);
        res["screenWidth"] = GetSystemMetrics(78) > 0 ? GetSystemMetrics(78) : GetSystemMetrics(0);
        res["screenHeight"] = GetSystemMetrics(79) > 0 ? GetSystemMetrics(79) : GetSystemMetrics(1);
        res["activeHwnd"] = target.ToInt64();
        res["activeTitle"] = GetTitle(target);
        var rectMap = new Dictionary<string, object>();
        rectMap["left"] = rc.Left; rectMap["top"] = rc.Top; rectMap["right"] = rc.Right; rectMap["bottom"] = rc.Bottom;
        res["activeRect"] = rectMap;
        res["escapePressed"] = esc;
        res["windows"] = wins;
        res["elements"] = includeElements ? InspectUiaElements(target, 45) : new List<Dictionary<string, object>>();
        return res;
    }

    public static Dictionary<string, object> ResolvePointForLabelOrCenter(string targetHint, string labelHint) {
        IntPtr target = ResolveTargetWindow(targetHint);
        var outMap = new Dictionary<string, object>();
        if (target == IntPtr.Zero) {
            POINT pt; GetCursorPos(out pt);
            outMap["x"] = pt.X; outMap["y"] = pt.Y; outMap["matchedLabel"] = labelHint ?? "Posição atual";
            return outMap;
        }

        if (!string.IsNullOrWhiteSpace(labelHint)) {
            var el = FindLiveAutomationElementByName(target, labelHint);
            if (el != null) {
                var r = el.Current.BoundingRectangle;
                outMap["x"] = (int)Math.Round(r.Left + r.Width / 2.0);
                outMap["y"] = (int)Math.Round(r.Top + r.Height / 2.0);
                outMap["matchedLabel"] = el.Current.Name;
                return outMap;
            }
        }

        RECT rc; GetWindowRect(target, out rc);
        outMap["x"] = (rc.Left + rc.Right) / 2;
        outMap["y"] = (rc.Top + rc.Bottom) / 2;
        outMap["matchedLabel"] = GetTitle(target);
        return outMap;
    }

    public static Dictionary<string, object> ClickDrive(int? x, int? y, string button, int clicks, string labelHint) {
        IntPtr target = ResolveTargetWindow("");
        int tx, ty;
        string resolvedName = labelHint ?? "";

        if (x.HasValue && y.HasValue) {
            tx = x.Value; ty = y.Value;
        } else if (!string.IsNullOrWhiteSpace(labelHint) && target != IntPtr.Zero) {
            var el = FindLiveAutomationElementByName(target, labelHint);
            if (el != null) {
                var r = el.Current.BoundingRectangle;
                tx = (int)Math.Round(r.Left + r.Width / 2.0);
                ty = (int)Math.Round(r.Top + r.Height / 2.0);
                resolvedName = el.Current.Name;
                ForceFocusWindow(target);
            } else {
                throw new InvalidOperationException("Controle '" + labelHint + "' não encontrado na janela '" + GetTitle(target) + "'.");
            }
        } else {
            // "clicar aqui": if cursor is resting over DiefraBot itself, click center of target window
            POINT pt; GetCursorPos(out pt);
            IntPtr under = WindowFromPoint(pt);
            if (GetTitle(under).ToLowerInvariant().Contains("diefrabot") && target != IntPtr.Zero) {
                RECT rc; GetWindowRect(target, out rc);
                tx = (rc.Left + rc.Right) / 2;
                ty = (rc.Top + rc.Bottom) / 2;
                ForceFocusWindow(target);
            } else {
                tx = pt.X; ty = pt.Y;
            }
        }

        SetCursorPos(tx, ty);
        Thread.Sleep(25);
        uint downF = button == "right" ? MOUSEEVENTF_RIGHTDOWN : MOUSEEVENTF_LEFTDOWN;
        uint upF = button == "right" ? MOUSEEVENTF_RIGHTUP : MOUSEEVENTF_LEFTUP;
        for (int i = 0; i < clicks; i++) {
            SendMouse(downF);
            Thread.Sleep(20);
            SendMouse(upF);
            if (i + 1 < clicks) Thread.Sleep(45);
        }
        var res = new Dictionary<string, object>();
        res["x"] = tx;
        res["y"] = ty;
        res["label"] = resolvedName;
        return res;
    }

    public static Dictionary<string, int> ScrollDrive(string direction, int amount) {
        IntPtr target = ResolveTargetWindow("");
        POINT pt; GetCursorPos(out pt);
        int sx = pt.X, sy = pt.Y;

        if (target != IntPtr.Zero) {
            IntPtr under = WindowFromPoint(pt);
            string underTitle = GetTitle(under).ToLowerInvariant();
            RECT rc;
            if (GetWindowRect(target, out rc)) {
                bool insideTarget = pt.X >= (rc.Left + 15) && pt.X <= (rc.Right - 15) && pt.Y >= (rc.Top + 40) && pt.Y <= (rc.Bottom - 15);
                if (!insideTarget || underTitle.Contains("diefrabot")) {
                    sx = (rc.Left + rc.Right) / 2;
                    sy = (rc.Top + rc.Bottom) / 2;
                    SetCursorPos(sx, sy);
                    Thread.Sleep(25);
                }
            }
            ForceFocusWindow(target);
        }

        if (direction == "up" || direction == "down") {
            int delta = 120 * amount * (direction == "up" ? 1 : -1);
            SendMouse(MOUSEEVENTF_WHEEL, unchecked((uint)delta));
        } else {
            int delta = 120 * amount * (direction == "right" ? 1 : -1);
            SendMouse(MOUSEEVENTF_HWHEEL, unchecked((uint)delta));
        }
        var res = new Dictionary<string, int>();
        res["x"] = sx; res["y"] = sy;
        return res;
    }

    public static Dictionary<string, int> TypeDrive(string text) {
        IntPtr target = ResolveTargetWindow("");
        POINT pt; GetCursorPos(out pt);
        int cx = pt.X, cy = pt.Y;

        if (target != IntPtr.Zero) {
            ForceFocusWindow(target);
            string title = FoldAccents(GetTitle(target));
            if (title.Contains("bloco de notas") || title.Contains("notepad")) {
                var els = InspectUiaElements(target, 30);
                foreach (var el in els) {
                    string r = el["role"].ToString();
                    if (r == "Document" || r == "Edit") {
                        cx = Convert.ToInt32(el["x"]);
                        cy = Convert.ToInt32(el["y"]);
                        SetCursorPos(cx, cy);
                        Thread.Sleep(25);
                        SendMouse(MOUSEEVENTF_LEFTDOWN);
                        SendMouse(MOUSEEVENTF_LEFTUP);
                        Thread.Sleep(45);
                        break;
                    }
                }
            }
        }

        int typed = 0;
        foreach (char ch in text) {
            if (IsEscDown()) break;
            if (ch == '\n') {
                SendVk(0x0D, false);
                Thread.Sleep(15);
                SendVk(0x0D, true);
            } else if (ch != '\r') {
                SendUnicodeChar(ch);
            }
            typed++;
            Thread.Sleep(15);
        }
        var res = new Dictionary<string, int>();
        res["typed"] = typed; res["x"] = cx; res["y"] = cy;
        return res;
    }

    public static string PressDrive(string chord) {
        IntPtr target = ResolveTargetWindow("");
        if (target != IntPtr.Zero) ForceFocusWindow(target);

        string[] parts = chord.Split(new char[] { '+' }, StringSplitOptions.RemoveEmptyEntries);
        var vks = new List<ushort>();
        foreach (var p in parts) vks.Add(ResolveVk(p));
        if (vks.Count == 0) throw new ArgumentException("Atalho vazio");

        try {
            for (int i = 0; i < vks.Count - 1; i++) {
                SendVk(vks[i], false);
                Thread.Sleep(15);
            }
            SendVk(vks[vks.Count - 1], false);
            Thread.Sleep(22);
            SendVk(vks[vks.Count - 1], true);
        } finally {
            for (int i = vks.Count - 2; i >= 0; i--) {
                SendVk(vks[i], true);
            }
        }
        return chord + " enviado para '" + GetTitle(target) + "'";
    }

    public static void DragDrive(int x1, int y1, int x2, int y2) {
        SetCursorPos(x1, y1);
        Thread.Sleep(30);
        SendMouse(MOUSEEVENTF_LEFTDOWN);
        int steps = 12;
        for (int i = 1; i <= steps; i++) {
            if (IsEscDown()) break;
            int ix = x1 + (x2 - x1) * i / steps;
            int iy = y1 + (y2 - y1) * i / steps;
            SetCursorPos(ix, iy);
            Thread.Sleep(15);
        }
        SendMouse(MOUSEEVENTF_LEFTUP);
    }

    public static string FocusByTitle(string titleQuery) {
        IntPtr target = ResolveTargetWindow(titleQuery);
        if (target == IntPtr.Zero) throw new InvalidOperationException("Janela contendo '" + titleQuery + "' não encontrada.");
        ForceFocusWindow(target);
        return GetTitle(target);
    }

    public static string OpenSafeTarget(string target) {
        string low = FoldAccents(target.Trim());
        var beforeSet = new HashSet<long>();
        foreach (var w in ListExternalWindows()) beforeSet.Add(Convert.ToInt64(w["hwnd"]));

        string launchArg = null;
        if (low == "notepad" || low == "bloco de notas") launchArg = "notepad.exe";
        else if (low == "calc" || low == "calculadora") launchArg = "calc.exe";
        else if (low == "mspaint" || low == "paint") launchArg = "mspaint.exe";
        else if (low == "explorer" || low == "explorador" || low == "explorador de arquivos") launchArg = "explorer.exe";
        else if (low == "downloads") launchArg = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile) + "\\Downloads";
        else if (low == "documentos" || low == "documents") launchArg = Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments);
        else if (low == "desktop" || low == "area de trabalho") launchArg = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
        else if (target.Trim().StartsWith("https://", StringComparison.OrdinalIgnoreCase) ||
                 target.Trim().StartsWith("http://127.0.0.1", StringComparison.OrdinalIgnoreCase) ||
                 target.Trim().StartsWith("http://localhost", StringComparison.OrdinalIgnoreCase)) {
            launchArg = target.Trim();
        }

        if (launchArg == null) {
            throw new InvalidOperationException("Alvo '" + target + "' fora da lista segura rápida (use 'focar <janela>' para janelas já abertas).");
        }

        Process.Start(new ProcessStartInfo(launchArg) { UseShellExecute = true });

        IntPtr spawnedHwnd = IntPtr.Zero;
        IntPtr fallbackMatch = IntPtr.Zero;
        for (int attempt = 0; attempt < 35; attempt++) {
            Thread.Sleep(100);
            var nowWins = ListExternalWindows();
            foreach (var w in nowWins) {
                long id = Convert.ToInt64(w["hwnd"]);
                string ft = FoldAccents(w["title"].ToString());
                if (!beforeSet.Contains(id)) {
                    spawnedHwnd = new IntPtr(id);
                    break;
                }
                if ((low == "notepad" || low == "bloco de notas") && (ft.Contains("bloco de notas") || ft.Contains("notepad"))) {
                    fallbackMatch = new IntPtr(id);
                }
            }
            if (spawnedHwnd != IntPtr.Zero) break;
        }

        IntPtr finalHwnd = spawnedHwnd != IntPtr.Zero ? spawnedHwnd : fallbackMatch;
        if (finalHwnd != IntPtr.Zero) {
            lastExternalHwnd = finalHwnd;
            ForceFocusWindow(finalHwnd);
            Thread.Sleep(220);
            return "Aberto e em foco: " + GetTitle(finalHwnd);
        }
        return "Iniciado: " + target;
    }

    static IntPtr FindDeepestChildAtScreenPoint(IntPtr rootHwnd, int sx, int sy) {
        POINT pt = new POINT { X = sx, Y = sy };
        IntPtr hit = WindowFromPoint(pt);
        if (hit != IntPtr.Zero && !GetTitle(hit).ToLowerInvariant().Contains("diefrabot")) return hit;
        return rootHwnd;
    }

    public static string BackgroundAct(string targetHint, string verb, int? x, int? y, string direction, int amount, string text, string label) {
        IntPtr hwnd = ResolveTargetWindow(targetHint);
        if (hwnd == IntPtr.Zero) throw new InvalidOperationException("Nenhuma janela alvo encontrada para o modo Background.");
        string winTitle = GetTitle(hwnd);
        RECT rc; GetWindowRect(hwnd, out rc);
        int cx = x ?? ((rc.Left + rc.Right) / 2);
        int cy = y ?? ((rc.Top + rc.Bottom) / 2);

        if (verb == "scroll") {
            int delta = 120 * amount * (direction == "up" ? 1 : -1);
            IntPtr child = FindDeepestChildAtScreenPoint(hwnd, cx, cy);
            IntPtr wParam = new IntPtr((delta << 16) & ~0xFFFF);
            IntPtr lParam = new IntPtr(((cy & 0xFFFF) << 16) | (cx & 0xFFFF));
            PostMessage(child, WM_MOUSEWHEEL, wParam, lParam);
            return "[Background] Rolagem enviada para '" + winTitle + "' sem mover seu mouse.";
        }

        if (verb == "type") {
            IntPtr editChild = FindWindowEx(hwnd, IntPtr.Zero, "RichEditD2DPT", null);
            if (editChild == IntPtr.Zero) editChild = FindWindowEx(hwnd, IntPtr.Zero, "Edit", null);
            if (editChild == IntPtr.Zero) {
                var els = InspectUiaElements(hwnd, 35);
                foreach (var el in els) {
                    string r = el["role"].ToString();
                    if (r == "Document" || r == "Edit") {
                        editChild = FindDeepestChildAtScreenPoint(hwnd, Convert.ToInt32(el["x"]), Convert.ToInt32(el["y"]));
                        break;
                    }
                }
            }
            if (editChild == IntPtr.Zero) editChild = FindDeepestChildAtScreenPoint(hwnd, cx, cy);
            foreach (char ch in (text ?? "")) {
                PostMessage(editChild, WM_CHAR, new IntPtr((int)ch), IntPtr.Zero);
                Thread.Sleep(8);
            }
            return "[Background] Texto enviado diretamente para '" + winTitle + "' sem mover seu cursor.";
        }

        if (verb == "click" || verb == "double_click") {
            if (!string.IsNullOrWhiteSpace(label)) {
                var el = FindLiveAutomationElementByName(hwnd, label);
                if (el != null) {
                    object invObj;
                    if (el.TryGetCurrentPattern(InvokePattern.Pattern, out invObj)) {
                        ((InvokePattern)invObj).Invoke();
                        return "[Background UIA] Controle '" + el.Current.Name + "' acionado em '" + winTitle + "' sem mover seu mouse!";
                    }
                    object selObj;
                    if (el.TryGetCurrentPattern(SelectionItemPattern.Pattern, out selObj)) {
                        ((SelectionItemPattern)selObj).Select();
                        return "[Background UIA] Aba/item '" + el.Current.Name + "' selecionado em '" + winTitle + "' sem mover seu mouse!";
                    }
                    var br = el.Current.BoundingRectangle;
                    cx = (int)(br.Left + br.Width / 2);
                    cy = (int)(br.Top + br.Height / 2);
                }
            }
            IntPtr child = FindDeepestChildAtScreenPoint(hwnd, cx, cy);
            POINT clientPt = new POINT { X = cx, Y = cy };
            ScreenToClient(child, ref clientPt);
            IntPtr lParam = new IntPtr(((Math.Max(0, clientPt.Y) & 0xFFFF) << 16) | (Math.Max(0, clientPt.X) & 0xFFFF));
            PostMessage(child, WM_LBUTTONDOWN, new IntPtr(1), lParam);
            PostMessage(child, WM_LBUTTONUP, IntPtr.Zero, lParam);
            return "[Background] Clique enviado para '" + winTitle + "' em (" + cx + ", " + cy + ") sem mover seu cursor.";
        }

        if (verb == "press") {
            string chord = (text ?? "").ToLowerInvariant();
            if (chord == "ctrl+tab" || chord == "ctrl+shift+tab") {
                try {
                    var root = AutomationElement.FromHandle(hwnd);
                    var walker = TreeWalker.ControlViewWalker;
                    var q = new Queue<AutomationElement>();
                    q.Enqueue(root);
                    var tabs = new List<AutomationElement>();
                    int v = 0;
                    while (q.Count > 0 && v < 250) {
                        var c = q.Dequeue(); v++;
                        if (c.Current.ControlType == ControlType.TabItem) tabs.Add(c);
                        var ch = walker.GetFirstChild(c);
                        while (ch != null && q.Count < 350) { q.Enqueue(ch); ch = walker.GetNextSibling(ch); }
                    }
                    if (tabs.Count > 1) {
                        int sel = 0;
                        for (int i = 0; i < tabs.Count; i++) {
                            object p;
                            if (tabs[i].TryGetCurrentPattern(SelectionItemPattern.Pattern, out p) && ((SelectionItemPattern)p).Current.IsSelected) {
                                sel = i; break;
                            }
                        }
                        int nextIdx = chord == "ctrl+shift+tab" ? (sel - 1 + tabs.Count) % tabs.Count : (sel + 1) % tabs.Count;
                        object np;
                        if (tabs[nextIdx].TryGetCurrentPattern(SelectionItemPattern.Pattern, out np)) {
                            ((SelectionItemPattern)np).Select();
                            return "[Background UIA] Alternado para a aba '" + tabs[nextIdx].Current.Name + "' sem mover seu mouse!";
                        }
                    }
                } catch {}
            }
            if (chord.Contains("+")) {
                return "[Background] Atalho com modificador (" + chord + ") requer o modo Drive no Windows (PostMessage não altera estado global de Ctrl/Alt).";
            }
            ushort vk = ResolveVk(chord);
            IntPtr child = FindDeepestChildAtScreenPoint(hwnd, cx, cy);
            PostMessage(child, WM_KEYDOWN, new IntPtr(vk), IntPtr.Zero);
            PostMessage(child, WM_KEYUP, new IntPtr(vk), IntPtr.Zero);
            return "[Background] Tecla '" + chord + "' enviada para '" + winTitle + "'.";
        }

        return "[Background] Concluído em '" + winTitle + "'.";
    }
}
