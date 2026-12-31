ENTRY(_start)

MEMORY {
  ROM   (rx)  : ORIGIN = 0x08000000, LENGTH = 128K
  IWRAM (rwx) : ORIGIN = 0x03000000, LENGTH = 32K
  EWRAM (rwx) : ORIGIN = 0x02000000, LENGTH = 256K
}

SECTIONS {
  .gba_header 0x08000000 : {
    KEEP(*(.gba_header))
  } > ROM

  .text : ALIGN(4) {
    *(.text.startup)
    *(.text .text.*)
    *(.glue_7)
    *(.glue_7t)
    . = ALIGN(4);
  } > ROM

  .rodata : ALIGN(4) {
    KEEP(*(.rodata.savetype))
    *(.rodata .rodata.*)
    . = ALIGN(4);
  } > ROM

  __iwram_lma = LOADADDR(.iwram);
  .iwram : ALIGN(4) {
    __iwram_start = .;
    *(.iwram .iwram.*)
    . = ALIGN(4);
    __iwram_end = .;
  } > IWRAM AT> ROM

  __data_lma = LOADADDR(.data);
  .data : ALIGN(4) {
    __data_start = .;
    *(.data .data.*)
    . = ALIGN(4);
    __data_end = .;
  } > EWRAM AT> ROM

  .bss (NOLOAD) : ALIGN(4) {
    __bss_start = .;
    *(.bss .bss.* COMMON)
    . = ALIGN(4);
    __bss_end = .;
  } > EWRAM

  /DISCARD/ : {
    *(.ARM.exidx* .ARM.extab* .comment .note*)
  }
}
