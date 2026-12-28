using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;

namespace WinPlay.Desktop;

// A control's id is a string; a video session's id is a number. Keep both
// and the original boolean/string values on the wire without reflection.
internal sealed record DesktopEvent(
    string type, JsonNode? id = null, JsonNode? value = null, bool? open = null,
    bool? focused = null, string? action = null, bool? remember = null,
    int? steps = null, bool? down = null, JsonElement? message = null, string? reason = null);

internal sealed record VideoViewport(int width, int height, bool strictPixels, bool fullScreen)
{
    public string type => "video-viewport";
}

[JsonSourceGenerationOptions(DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull)]
[JsonSerializable(typeof(JsonElement))]
[JsonSerializable(typeof(DesktopEvent))]
[JsonSerializable(typeof(VideoViewport))]
internal sealed partial class DesktopJson : JsonSerializerContext { }
