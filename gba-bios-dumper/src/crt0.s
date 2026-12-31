/*
 * GBA BIOS Dumper - ARM7TDMI Startup & BIOS SWI Wrappers
 * Pure bare-metal startup (no external SDK required)
 */

    .section .gba_header, "ax"
    .arm
    .global _header_entry
_header_entry:
    b       _start
    /* Remaining 188 bytes (0x04..0xBF) are populated by tools/fix_gba_header.py */
    .space  188, 0

    .section .text.startup, "ax"
    .arm
    .align  2
    .global _start
_start:
    /* Disable interrupts (REG_IME = 0) */
    mov     r0, #0x04000000
    add     r0, r0, #0x208
    mov     r1, #0
    strh    r1, [r0]

    /* Configure IRQ stack (0x03007FA0) */
    mov     r0, #0x12
    msr     cpsr_c, r0
    ldr     sp, =0x03007FA0

    /* Configure System stack (0x03007F00) */
    mov     r0, #0x1F
    msr     cpsr_c, r0
    ldr     sp, =0x03007F00

    /* Safe real-hardware Game Pak waitstates:
     * SRAM = 8 cycles (bits 0..1 = 3), WS0 = 3/1 cycles, Prefetch ON (0x4317) */
    mov     r0, #0x04000000
    add     r0, r0, #0x204
    ldr     r1, =0x4317
    strh    r1, [r0]

    /* Copy .iwram section from ROM to IWRAM (NOR Flash routines run from IWRAM) */
    ldr     r0, =__iwram_lma
    ldr     r1, =__iwram_start
    ldr     r2, =__iwram_end
1:
    cmp     r1, r2
    bcs     2f
    ldr     r3, [r0], #4
    str     r3, [r1], #4
    b       1b

2:
    /* Copy .data section from ROM to EWRAM */
    ldr     r0, =__data_lma
    ldr     r1, =__data_start
    ldr     r2, =__data_end
3:
    cmp     r1, r2
    bcs     4f
    ldr     r3, [r0], #4
    str     r3, [r1], #4
    b       3b

4:
    /* Zero-initialize .bss in EWRAM */
    ldr     r1, =__bss_start
    ldr     r2, =__bss_end
    mov     r3, #0
5:
    cmp     r1, r2
    bcs     6f
    str     r3, [r1], #4
    b       5b

6:
    /* Jump to C main() (supports both Thumb and ARM) */
    ldr     r0, =main
    bx      r0

_halt_loop:
    b       _halt_loop

/*
 * Thumb-1 BIOS SWI helpers (safe interworking via bx lr)
 */
    .section .text, "ax"
    .thumb
    .align  2

/* uint32_t swi_midi_key_2_freq(uint32_t wa_addr, uint32_t mk, uint32_t fp) */
    .global swi_midi_key_2_freq
    .thumb_func
swi_midi_key_2_freq:
    swi     #0x1F
    bx      lr

/* uint32_t swi_bios_checksum(void) */
    .global swi_bios_checksum
    .thumb_func
swi_bios_checksum:
    swi     #0x0D
    bx      lr
