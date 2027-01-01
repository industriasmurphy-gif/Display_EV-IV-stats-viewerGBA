#---------------------------------------------------------------------------------
.SUFFIXES:
#---------------------------------------------------------------------------------
ifeq ($(strip $(DEVKITARM)),)
$(error "Please set DEVKITARM in your environment. export DEVKITARM=<path to>devkitARM")
endif

ifeq ($(strip $(DEVKITPRO)),)
$(error "Please set DEVKITPRO in your environment. export DEVKITPRO=<path to>devkitPro")
endif

TOPDIR ?= $(CURDIR)

#---------------------------------------------------------------------------------
# Target & NDS Banner metadata (defined before ds_rules so %.nds picks them up)
#---------------------------------------------------------------------------------
TARGET		:=	murphy-gba-flasher
BUILD		:=	build
SOURCES		:=	source
INCLUDES	:=	include
ICON		:=	icon.bmp

GAME_TITLE		:=	MURPHY GAMES GBA FLASHER
GAME_SUBTITLE1	:=	Slot-2 NOR Flasher v1.2
GAME_SUBTITLE2	:=	Spansion 227E / M29EW / 28F
GAME_ICON		:=	$(TOPDIR)/$(ICON)

include $(DEVKITARM)/ds_rules

#---------------------------------------------------------------------------------
# Compiler & Linker options
#---------------------------------------------------------------------------------
ARCH		:=	-march=armv5te -mtune=arm946e-s
CFLAGS		:=	-g -Wall -Wextra -O2 -ffunction-sections -fdata-sections $(ARCH) $(INCLUDE) -DARM9
LDFLAGS		:=	-specs=ds_arm9.specs -g $(ARCH) -Wl,-Map,$(notdir $*.map) -Wl,--gc-sections
LIBNDS		?=	$(DEVKITPRO)/libnds
CALICO		?=	$(DEVKITPRO)/calico
LIBS		:=	-lfat -lnds9
LIBDIRS		:=	$(LIBNDS) $(CALICO)

ifneq ($(BUILD),$(notdir $(CURDIR)))

export OUTPUT	:=	$(CURDIR)/$(TARGET)
export TOPDIR	:=	$(CURDIR)
export VPATH	:=	$(foreach dir,$(SOURCES),$(CURDIR)/$(dir))
export DEPSDIR	:=	$(CURDIR)/$(BUILD)

CFILES		:=	$(foreach dir,$(SOURCES),$(notdir $(wildcard $(dir)/*.c)))
export OFILES	:=	$(CFILES:.c=.o)
export INCLUDE	:=	$(foreach dir,$(INCLUDES),-I$(CURDIR)/$(dir)) \
					$(foreach dir,$(LIBDIRS),-I$(dir)/include) \
					-I$(CURDIR)/$(BUILD)
export LIBPATHS	:=	$(foreach dir,$(LIBDIRS),-L$(dir)/lib)

export LD		:=	$(CC)

.PHONY: $(BUILD) clean all

all: $(BUILD)

$(BUILD):
	@[ -d $@ ] || mkdir -p $@
	@$(MAKE) --no-print-directory -C $(BUILD) -f $(CURDIR)/Makefile

clean:
	@echo clean ...
	@rm -fr $(BUILD) $(TARGET).elf $(TARGET).nds

else

DEPENDS	:=	$(OFILES:.o=.d)

$(OUTPUT).nds	:	$(OUTPUT).elf

$(OUTPUT).elf	:	$(OFILES)

-include $(DEPENDS)

endif
