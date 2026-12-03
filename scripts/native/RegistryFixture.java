import com.google.gson.GsonBuilder;
import io.netty.buffer.ByteBuf;
import io.netty.buffer.Unpooled;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import net.minecraft.SharedConstants;
import net.minecraft.core.Holder;
import net.minecraft.core.IdMapper;
import net.minecraft.core.RegistryAccess;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.core.registries.Registries;
import net.minecraft.data.registries.VanillaRegistries;
import net.minecraft.network.FriendlyByteBuf;
import net.minecraft.network.RegistryFriendlyByteBuf;
import net.minecraft.network.protocol.game.ClientboundUpdateAttributesPacket;
import net.minecraft.server.Bootstrap;
import net.minecraft.world.entity.ai.attributes.AttributeInstance;
import net.minecraft.world.entity.ai.attributes.Attributes;
import net.minecraft.world.level.biome.Biome;
import net.minecraft.world.level.biome.Biomes;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.chunk.LevelChunkSection;
import net.minecraft.world.level.chunk.PalettedContainer;
import net.minecraft.world.level.chunk.Strategy;

/** Independent wire fixtures serialized by the integrity-verified official 26.2 runtime. */
public final class RegistryFixture {
  private static Map<String, Object> encodedSection(LevelChunkSection section) {
    ByteBuf raw = Unpooled.buffer();
    try {
      section.write(new FriendlyByteBuf(raw));
      byte[] bytes = new byte[raw.readableBytes()];
      raw.getBytes(0, bytes);
      Map<String, Object> value = new LinkedHashMap<>();
      value.put("base64", Base64.getEncoder().encodeToString(bytes));
      value.put("length", bytes.length);
      value.put("blockCount", raw.getUnsignedShort(0));
      value.put("fluidCount", raw.getUnsignedShort(2));
      value.put("bitsPerBlock", raw.getUnsignedByte(4));
      return value;
    } finally { raw.release(); }
  }
  private static LevelChunkSection section(Holder<Biome> plains, IdMapper<Holder<Biome>> biomeIds) {
    PalettedContainer<BlockState> states = new PalettedContainer<>(Blocks.AIR.defaultBlockState(), Strategy.createForBlockStates(Block.BLOCK_STATE_REGISTRY));
    PalettedContainer<Holder<Biome>> biomes = new PalettedContainer<>(plains, Strategy.createForBiomes(biomeIds));
    return new LevelChunkSection(states, biomes);
  }
  public static void main(String[] arguments) throws Exception {
    SharedConstants.tryDetectVersion();
    Bootstrap.bootStrap();
    Holder<Biome> plains = VanillaRegistries.createLookup().lookupOrThrow(Registries.BIOME).getOrThrow(Biomes.PLAINS);
    IdMapper<Holder<Biome>> biomeIds = new IdMapper<>();
    biomeIds.add(plains); // The fixture's explicit synchronized registry maps plains to zero.
    Map<String, Object> result = new LinkedHashMap<>();
    result.put("version", "26.2");
    result.put("protocol", 776);
    result.put("biomeRegistry", Map.of("minecraft:plains", 0));
    result.put("air", encodedSection(section(plains, biomeIds)));
    LevelChunkSection mixed = section(plains, biomeIds);
    mixed.setBlockState(0, 0, 0, Blocks.STONE.defaultBlockState());
    mixed.setBlockState(1, 0, 0, Blocks.WATER.defaultBlockState());
    result.put("stoneAndWater", encodedSection(mixed));
    result.put("stoneStateId", Block.getId(Blocks.STONE.defaultBlockState()));
    result.put("waterStateId", Block.getId(Blocks.WATER.defaultBlockState()));
    LevelChunkSection direct = section(plains, biomeIds);
    for (int index = 0; index < 4096; index++) {
      direct.setBlockState(index & 15, index >> 8, (index >> 4) & 15, Block.BLOCK_STATE_REGISTRY.byId(index));
    }
    result.put("directPalette", encodedSection(direct));
    AttributeInstance speed = new AttributeInstance(Attributes.MOVEMENT_SPEED, ignored -> {});
    speed.setBaseValue(0.12);
    ByteBuf raw = Unpooled.buffer();
    try {
      RegistryFriendlyByteBuf buffer = new RegistryFriendlyByteBuf(raw, RegistryAccess.fromRegistryOfRegistries(BuiltInRegistries.REGISTRY));
      ClientboundUpdateAttributesPacket.STREAM_CODEC.encode(buffer, new ClientboundUpdateAttributesPacket(42, List.of(speed)));
      byte[] bytes = new byte[raw.readableBytes()];
      raw.getBytes(0, bytes);
      result.put("movementSpeedAttribute", Map.of("entityId", 42, "baseValue", 0.12, "attributeId", BuiltInRegistries.ATTRIBUTE.getId(Attributes.MOVEMENT_SPEED.value()), "hex", java.util.HexFormat.of().formatHex(bytes)));
    } finally { raw.release(); }
    Files.writeString(Path.of(arguments[0]), new GsonBuilder().setPrettyPrinting().create().toJson(result) + "\n");
  }
}
