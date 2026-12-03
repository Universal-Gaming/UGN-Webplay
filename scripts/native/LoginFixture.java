import com.google.gson.GsonBuilder;
import com.mojang.authlib.GameProfile;
import io.netty.buffer.ByteBuf;
import io.netty.buffer.Unpooled;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Base64;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import net.minecraft.SharedConstants;
import net.minecraft.network.FriendlyByteBuf;
import net.minecraft.network.protocol.login.ClientboundHelloPacket;
import net.minecraft.network.protocol.login.ClientboundLoginFinishedPacket;
import net.minecraft.network.protocol.login.ServerboundHelloPacket;

/** Writes synthetic, public-only protocol facts. No private key or service credential is saved. */
public final class LoginFixture {
  private static Map<String, Object> encoded(int packetId, ByteBuf buffer) {
    byte[] payload = new byte[buffer.readableBytes()];
    buffer.getBytes(0, payload);
    ByteBuf packet = Unpooled.buffer();
    try {
      new FriendlyByteBuf(packet).writeVarInt(packetId);
      packet.writeBytes(payload);
      byte[] bytes = new byte[packet.readableBytes()];
      packet.getBytes(0, bytes);
      return Map.of("packetId", packetId, "payloadHex", HexFormat.of().formatHex(payload), "packetHex", HexFormat.of().formatHex(bytes));
    } finally { packet.release(); buffer.release(); }
  }
  public static void main(String[] arguments) throws Exception {
    SharedConstants.tryDetectVersion();
    String username = "FixturePlayer";
    UUID profileId = UUID.fromString("12345678-1234-4234-9234-123456789abc");
    UUID sessionId = UUID.fromString("11111111-2222-4333-8444-555555555555");
    // Synthetic public-only key captured for reproducible fixtures. Its private half
    // is not retained and this key must never be used by a production connection.
    byte[] publicKey = Base64.getDecoder().decode("MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDV6Sw3cVgjslrXO4uS1YGRAFEjdt2BG/jrB9ZsWZVVdin/t6OqeIyQAgUHVWpd/+FVobJ1z1msvT4wwZAUjmsGXZA6mrfrJYk1T5otqiqu4NYpXjTJR8GppxNhPRSg1Jeo+q8FUl8t0pOrz+mlynvjyuMP/YRCpVHPU/DMzKkChwIDAQAB");
    byte[] nonce = new byte[] {1, 2, 3, 4};
    Map<String, Object> result = new LinkedHashMap<>();
    result.put("version", "26.2"); result.put("protocol", 776);
    result.put("source", Map.of("serverSha1", "823e2250d24b3ddac457a60c92a6a941943fcd6a", "generator", "scripts/native/LoginFixture.java"));
    result.put("username", username); result.put("profileId", profileId.toString()); result.put("sessionId", sessionId.toString());
    result.put("publicKeyDerBase64", Base64.getEncoder().encodeToString(publicKey));
    result.put("nonceHex", HexFormat.of().formatHex(nonce));
    FriendlyByteBuf start = new FriendlyByteBuf(Unpooled.buffer());
    ServerboundHelloPacket.STREAM_CODEC.encode(start, new ServerboundHelloPacket(username, profileId));
    result.put("loginStart", encoded(0, start));
    for (boolean online : new boolean[] {true, false}) {
      FriendlyByteBuf hello = new FriendlyByteBuf(Unpooled.buffer());
      ClientboundHelloPacket.STREAM_CODEC.encode(hello, new ClientboundHelloPacket("", publicKey, nonce, online));
      result.put(online ? "encryptionRequestOnline" : "encryptionRequestOffline", encoded(1, hello));
    }
    ByteBuf success = Unpooled.buffer();
    ClientboundLoginFinishedPacket.STREAM_CODEC.encode(success, new ClientboundLoginFinishedPacket(new GameProfile(profileId, username), sessionId));
    result.put("loginSuccess", encoded(2, success));
    Files.writeString(Path.of(arguments[0]), new GsonBuilder().setPrettyPrinting().create().toJson(result) + "\n");
  }
}
