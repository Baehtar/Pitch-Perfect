using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: AssemblyTitle("Pitchperfect")]
[assembly: AssemblyProduct("Pitchperfect")]
[assembly: AssemblyDescription("Offline vocal pitch editor")]
[assembly: AssemblyVersion("1.3.0.0")]
[assembly: AssemblyFileVersion("1.3.0.0")]

namespace Pitchperfect
{
    internal static class Program
    {
        [STAThread]
        private static void Main()
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new EditorWindow());
        }
    }

    internal sealed class EditorWindow : Form
    {
        // Requests to this reserved origin are served directly from assembly resources.
        private const string Origin = "https://pitchperfect.invalid/";
        private readonly WebView2 editor = new WebView2();
        private static readonly Dictionary<string, string> ContentTypes =
            new Dictionary<string, string>(StringComparer.Ordinal) {
                { "index.html", "text/html; charset=utf-8" },
                { "app.js", "text/javascript; charset=utf-8" },
                { "dsp.js", "text/javascript; charset=utf-8" },
                { "demo.js", "text/javascript; charset=utf-8" },
                { "recorder.js", "text/javascript; charset=utf-8" },
                { "capture-worklet.js", "text/javascript; charset=utf-8" },
                { "stems.js", "text/javascript" }, { "stems-worker.js", "text/javascript" },
                { "stems-engine/apply.js", "text/javascript" }, { "stems-engine/dsp.js", "text/javascript" },
                { "stems-engine/wav-utils.js", "text/javascript" }, { "stems-engine/ort.wasm.min.mjs", "text/javascript" },
                { "stems-engine/ort-wasm-simd-threaded.mjs", "text/javascript" },
                { "stems-engine/ort-wasm-simd-threaded.wasm", "application/wasm" },
                { "stems-engine/htdemucs.onnx", "application/octet-stream" },
                { "style.css", "text/css; charset=utf-8" },
                { "mark.svg", "image/svg+xml" }
            };

        internal EditorWindow()
        {
            Text = "Pitchperfect";
            Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            BackColor = Color.White;
            StartPosition = FormStartPosition.CenterScreen;
            AutoScaleMode = AutoScaleMode.Dpi;
            MinimumSize = new Size(420, 420);
            Rectangle bounds = Screen.FromPoint(Cursor.Position).WorkingArea;
            Size = new Size(Math.Min(1350, bounds.Width), Math.Min(940, bounds.Height));
            editor.Dock = DockStyle.Fill;
            editor.DefaultBackgroundColor = Color.White;
            Controls.Add(editor);
            Shown += OpenEditor;
        }

        private async void OpenEditor(object sender, EventArgs args)
        {
            try
            {
                CoreWebView2Environment.SetLoaderDllFolderPath(AppDomain.CurrentDomain.BaseDirectory);
                string profile = Path.Combine(Environment.GetFolderPath(
                    Environment.SpecialFolder.LocalApplicationData), "Pitchperfect", "WebView2");
                var environment = await CoreWebView2Environment.CreateAsync(null, profile);
                if (IsDisposed) return;
                await editor.EnsureCoreWebView2Async(environment);
                if (IsDisposed) return;
                var core = editor.CoreWebView2;
                core.Settings.IsStatusBarEnabled = false;
                core.Settings.AreDefaultContextMenusEnabled = false;
                core.Settings.AreBrowserAcceleratorKeysEnabled = false;
                core.NavigationStarting += (s, e) => { e.Cancel = e.Uri != Origin + "index.html"; };
                core.NewWindowRequested += (s, e) => { e.Handled = true; };
                core.AddWebResourceRequestedFilter(Origin + "*", CoreWebView2WebResourceContext.All, CoreWebView2WebResourceRequestSourceKinds.All);
                core.WebResourceRequested += ServeAsset;
                core.DownloadStarting += ChooseExportFile;
                core.Navigate(Origin + "index.html");
            }
            catch (WebView2RuntimeNotFoundException)
            {
                StartupError("Install the Microsoft Edge WebView2 Evergreen Runtime, then reopen Pitchperfect.");
            }
            catch (Exception error)
            {
                StartupError("The editor could not start.\n\n" + error.Message);
            }
        }

        private void StartupError(string message)
        {
            if (IsDisposed) return;
            MessageBox.Show(this, message, "Pitchperfect", MessageBoxButtons.OK, MessageBoxIcon.Error);
            Close();
        }

        private void ServeAsset(object sender, CoreWebView2WebResourceRequestedEventArgs e)
        {
            string name = new Uri(e.Request.Uri).AbsolutePath.TrimStart('/');
            string type;
            var env = editor.CoreWebView2.Environment;
            if (!ContentTypes.TryGetValue(name, out type) || e.Request.Method != "GET")
            {
                e.Response = env.CreateWebResourceResponse(null, 404, "Not Found", "");
                return;
            }
            Stream content = null;
            if (name == "stems-engine/htdemucs.onnx")
            {
                string model = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "htdemucs.onnx");
                if (File.Exists(model)) content = File.OpenRead(model);
            }
            else content = Assembly.GetExecutingAssembly().GetManifestResourceStream("Studio." + name);
            if (content == null)
            {
                e.Response = env.CreateWebResourceResponse(null, 500, "Missing embedded asset", "");
                return;
            }
            e.Response = env.CreateWebResourceResponse(content, 200, "OK",
                "Content-Type: " + type + "\r\nCache-Control: no-store\r\nCross-Origin-Opener-Policy: same-origin\r\nCross-Origin-Embedder-Policy: require-corp");
        }

        private void ChooseExportFile(object sender, CoreWebView2DownloadStartingEventArgs e)
        {
            var deferral = e.GetDeferral();
            e.Handled = true;
            // Run the modal dialog after WebView2's callback returns to its message loop.
            BeginInvoke(new Action(delegate
            {
                try
                {
                    using (var dialog = new SaveFileDialog())
                    {
                        dialog.Title = "Save audio as WAV";
                        dialog.Filter = "WAV audio (*.wav)|*.wav";
                        dialog.DefaultExt = "wav";
                        dialog.FileName = Path.GetFileName(e.ResultFilePath);
                        dialog.OverwritePrompt = true;
                        if (dialog.ShowDialog(this) != DialogResult.OK) { e.Cancel = true; return; }
                        e.ResultFilePath = dialog.FileName;
                        e.DownloadOperation.StateChanged += ExportStateChanged;
                    }
                }
                catch (Exception error)
                {
                    e.Cancel = true;
                    MessageBox.Show(this, error.Message, "Export failed", MessageBoxButtons.OK, MessageBoxIcon.Error);
                }
                finally { deferral.Complete(); }
            }));
        }

        private void ExportStateChanged(object sender, object args)
        {
            var download = (CoreWebView2DownloadOperation)sender;
            if (download.State == CoreWebView2DownloadState.InProgress) return;
            download.StateChanged -= ExportStateChanged;
            if (IsDisposed || Disposing) return;
            string script = download.State == CoreWebView2DownloadState.Completed
                ? "notify('WAV saved.')"
                : "notify('The WAV export was interrupted. Choose Export WAV to try again.', true)";
            editor.CoreWebView2.ExecuteScriptAsync(script);
        }
    }
}
