import io.netty.buffer.ByteBuf;
import io.netty.buffer.Unpooled;
import net.minecraft.network.codec.ByteBufCodecs;
import net.minecraft.network.protocol.game.ServerboundAttackPacket;
import net.minecraft.network.protocol.game.ServerboundInteractPacket;
import net.minecraft.world.InteractionHand;
import net.minecraft.world.phys.Vec3;

public class InteractionFixture {
  static void attack(String name, int entityId) {
    ByteBuf buffer = Unpooled.buffer();
    ByteBufCodecs.VAR_INT.encode(buffer, 1);
    ServerboundAttackPacket.STREAM_CODEC.encode(buffer, new ServerboundAttackPacket(entityId));
    print(name, buffer);
  }
  static void interact(String name, int entityId, InteractionHand hand, Vec3 location, boolean secondary) {
    ByteBuf buffer = Unpooled.buffer();
    ByteBufCodecs.VAR_INT.encode(buffer, 26);
    ServerboundInteractPacket.STREAM_CODEC.encode(buffer, new ServerboundInteractPacket(entityId, hand, location, secondary));
    print(name, buffer);
  }
  static void print(String name, ByteBuf buffer) {
    StringBuilder hex = new StringBuilder();
    while (buffer.isReadable()) hex.append(String.format("%02x", buffer.readUnsignedByte()));
    System.out.println(name + "=" + hex);
    buffer.release();
  }
  public static void main(String[] arguments) {
    attack("attack_one", 1);
    attack("attack_300", 300);
    attack("attack_negative_one", -1);
    interact("main_zero", 300, InteractionHand.MAIN_HAND, Vec3.ZERO, false);
    interact("off_fractional", 42, InteractionHand.OFF_HAND, new Vec3(0.25, 1.5, -0.75), true);
    interact("main_continuation", 42, InteractionHand.MAIN_HAND, new Vec3(4.25, -8.5, 16), false);
  }
}
