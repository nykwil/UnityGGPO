using System;
using System.IO;
using UnityEditor;
using UnityEditor.Build;
using UnityEngine;

/// <summary>Batch-mode VectorWar builds: Windows players for scripts/run-player-validation.ps1 and the web demo.</summary>
public static class VectorWarBuild {
    const string ScenePath = "Assets/VectorWar/Runtime/Scenes/VectorWar.unity";
    public static void BuildMono() => Build(ScriptingImplementation.Mono2x, "Mono");
    public static void BuildIL2CPP() => Build(ScriptingImplementation.IL2CPP, "IL2CPP");
    /// <summary>Builds the web demo, a static site for hosts such as GitHub Pages, into build/players/Web.</summary>
    public static void BuildWeb() {
        string output = OutputDirectory("Web");
        var compression = PlayerSettings.WebGL.compressionFormat;
        bool fallback = PlayerSettings.WebGL.decompressionFallback;
        string template = PlayerSettings.WebGL.template;
        try {
            // Static hosts do not send Content-Encoding headers, so the loader decompresses the files itself.
            PlayerSettings.WebGL.compressionFormat = WebGLCompressionFormat.Gzip;
            PlayerSettings.WebGL.decompressionFallback = true;
            PlayerSettings.WebGL.template = "PROJECT:VectorWar";
            var report = BuildPipeline.BuildPlayer(new BuildPlayerOptions {
                scenes = new[] { ScenePath }, locationPathName = output, target = BuildTarget.WebGL, options = BuildOptions.None
            });
            if (report.summary.result != UnityEditor.Build.Reporting.BuildResult.Succeeded) throw new Exception("Web build failed.");
            Debug.Log("VECTORWAR_BUILD_PASS: Web " + output);
        } finally {
            PlayerSettings.WebGL.compressionFormat = compression;
            PlayerSettings.WebGL.decompressionFallback = fallback;
            PlayerSettings.WebGL.template = template;
        }
    }
    static string OutputDirectory(string name) {
        string configured = Environment.GetEnvironmentVariable("GEKKONET_BUILD_OUTPUT_DIR");
        return string.IsNullOrEmpty(configured) ? Path.GetFullPath(Path.Combine(Application.dataPath, "../../build/players/" + name)) : configured;
    }
    static void Build(ScriptingImplementation backend, string name) {
        string output = Path.Combine(OutputDirectory(name), "VectorWar.exe");
        var previous = PlayerSettings.GetScriptingBackend(NamedBuildTarget.Standalone);
        try {
            PlayerSettings.SetScriptingBackend(NamedBuildTarget.Standalone, backend);
            var report = BuildPipeline.BuildPlayer(new BuildPlayerOptions {
                scenes = new[] { ScenePath }, locationPathName = output, target = BuildTarget.StandaloneWindows64, options = BuildOptions.None
            });
            if (report.summary.result != UnityEditor.Build.Reporting.BuildResult.Succeeded) throw new Exception(name + " build failed.");
            Debug.Log("VECTORWAR_BUILD_PASS: " + name + " " + output);
        } finally { PlayerSettings.SetScriptingBackend(NamedBuildTarget.Standalone, previous); }
    }
}
