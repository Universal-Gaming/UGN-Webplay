import com.google.gson.GsonBuilder;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import io.netty.buffer.ByteBuf;
import io.netty.buffer.Unpooled;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import net.minecraft.SharedConstants;
import net.minecraft.network.FriendlyByteBuf;
import net.minecraft.network.protocol.common.ServerboundResourcePackPacket;

/** Public-only version facts and native pack status bytes from the official runtime. */
public final class ResourcePackFixture {
  public static void main(String[] arguments) throws Exception {
    SharedConstants.tryDetectVersion();
    JsonObject version;
    try (var input = ResourcePackFixture.class.getClassLoader().getResourceAsStream("version.json")) {
      if (input == null) throw new IllegalStateException("Official version metadata is unavailable");
      version = JsonParser.parseReader(new InputStreamReader(input, StandardCharsets.UTF_8)).getAsJsonObject();
    }
    if (!version.get("id").getAsString().equals("26.2") || version.get("protocol_version").getAsInt() != 776) throw new IllegalStateException("Unexpected official release");
    var packVersion = version.getAsJsonObject("pack_version");
    UUID id = UUID.fromString("12345678-1234-4234-9234-123456789abc");
    Map<String, Object> actions = new LinkedHashMap<>();
    for (var action : ServerboundResourcePackPacket.Action.values()) {
      ByteBuf raw = Unpooled.buffer();
      try {
        ServerboundResourcePackPacket.STREAM_CODEC.encode(new FriendlyByteBuf(raw), new ServerboundResourcePackPacket(id, action));
        byte[] bytes = new byte[raw.readableBytes()];
        raw.getBytes(0, bytes);
        actions.put(action.name(), Map.of("result", action.ordinal(), "terminal", action.isTerminal(), "payloadHex", HexFormat.of().formatHex(bytes)));
      } finally { raw.release(); }
    }
    Map<String, Object> result = new LinkedHashMap<>();
    result.put("version", "26.2");
    result.put("protocol", version.get("protocol_version").getAsInt());
    result.put("resourcePackVersion", new int[] {packVersion.get("resource_major").getAsInt(), packVersion.get("resource_minor").getAsInt()});
    result.put("uuid", id.toString());
    result.put("source", Map.of("serverSha1", "823e2250d24b3ddac457a60c92a6a941943fcd6a", "generator", "scripts/native/ResourcePackFixture.java", "codec", "ServerboundResourcePackPacket.STREAM_CODEC"));
    result.put("actions", actions);
    Files.writeString(Path.of(arguments[0]), new GsonBuilder().setPrettyPrinting().create().toJson(result) + "\n");
  }
}
