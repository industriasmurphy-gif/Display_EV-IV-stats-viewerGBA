# GBA BIOS Dumper - Bare-metal ARM7TDMI Makefile
# Requires only: arm-none-eabi-gcc (gcc-arm-none-eabi) and python3

PREFIX  := arm-none-eabi-
CC      := $(PREFIX)gcc
AS      := $(PREFIX)as
OBJCOPY := $(PREFIX)objcopy

TARGET  := gba-bios-dumper
BUILD   := build

CFLAGS  := -mcpu=arm7tdmi -mthumb -mthumb-interwork -O2 -Wall -Wextra -Werror \
           -ffreestanding -fno-builtin -fno-exceptions -fdata-sections -ffunction-sections
# IWRAM NOR Flash code is compiled in ARM/Thumb-interwork cleanly; -mlong-calls ensures safe IWRAM <-> ROM transitions
NORFLAGS := -mcpu=arm7tdmi -marm -mthumb-interwork -O2 -Wall -Wextra -Werror \
            -ffreestanding -fno-builtin -mlong-calls
ASFLAGS := -mcpu=arm7tdmi -mthumb-interwork
LDFLAGS := -mcpu=arm7tdmi -mthumb-interwork -nostartfiles -T gba.ld -Wl,--gc-sections

OBJS := $(BUILD)/crt0.o $(BUILD)/main.o $(BUILD)/nor_flash.o

.PHONY: all clean

all: $(TARGET).gba

$(BUILD):
	mkdir -p $(BUILD)

$(BUILD)/crt0.o: src/crt0.s | $(BUILD)
	$(AS) $(ASFLAGS) $< -o $@

$(BUILD)/main.o: src/main.c src/font8x8.h src/nor_flash.h | $(BUILD)
	$(CC) $(CFLAGS) -c $< -o $@

$(BUILD)/nor_flash.o: src/nor_flash.c src/nor_flash.h | $(BUILD)
	$(CC) $(NORFLAGS) -c $< -o $@

$(BUILD)/$(TARGET).elf: $(OBJS) gba.ld
	$(CC) $(LDFLAGS) $(OBJS) -lgcc -o $@

$(TARGET).gba: $(BUILD)/$(TARGET).elf tools/fix_gba_header.py
	$(OBJCOPY) -O binary $< $@
	python3 tools/fix_gba_header.py $@

clean:
	rm -rf $(BUILD) $(TARGET).gba
