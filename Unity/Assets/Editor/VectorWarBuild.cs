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
    /// <summary>
    /// Builds the web demo, a static site for hosts such as GitHub Pages, into build/players/Web. The project's Web settings
    /// select its page and let the loader decompress the files, because static hosts do not send Content-Encoding headers.
    /// </summary>
    public static void BuildWeb() => BuildPlayer("Web", OutputDirectory("Web"), BuildTarget.WebGL);
    static string OutputDirectory(string name) {
        string configured = Environment.GetEnvironmentVariable("GEKKONET_BUILD_OUTPUT_DIR");
        return string.IsNullOrEmpty(configured) ? Path.GetFullPath(Path.Combine(Application.dataPath, "../../build/players/" + name)) : configured;
    }
    static void Build(ScriptingImplementation backend, string name) {
        var previous = PlayerSettings.GetScriptingBackend(NamedBuildTarget.Standalone);
        try {
            PlayerSettings.SetScriptingBackend(NamedBuildTarget.Standalone, backend);
            BuildPlayer(name, Path.Combine(OutputDirectory(name), "VectorWar.exe"), BuildTarget.StandaloneWindows64);
        } finally { PlayerSettings.SetScriptingBackend(NamedBuildTarget.Standalone, previous); }
    }
    static void BuildPlayer(string name, string output, BuildTarget target) {
        var report = BuildPipeline.BuildPlayer(new BuildPlayerOptions {
            scenes = new[] { ScenePath }, locationPathName = output, target = target, options = BuildOptions.None
        });
        if (report.summary.result != UnityEditor.Build.Reporting.BuildResult.Succeeded) throw new Exception(name + " build failed.");
        Debug.Log("VECTORWAR_BUILD_PASS: " + name + " " + output);
    }
}
