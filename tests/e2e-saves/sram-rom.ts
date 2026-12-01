/**
 * A tiny NES test cartridge with battery-backed RAM (NROM, iNES battery flag), for the in-game save
 * tests. Every press of A adds 1 to the first byte of the battery RAM ($6000), the way a game writes
 * its save when the player saves from its own menu. Nothing is drawn: tests read the save data.
 *
 *   main:  wait for vblank
 *          strobe controller 1, read A (first bit)
 *          if A is down now and was up last frame: INC $6000
 *          remember this frame's A, loop
 */
export function sramTestRom(): Uint8Array {
    // prettier-ignore
    const code = [
        0x78,                   // C000 sei
        0xD8,                   // C001 cld
        0xA2, 0x40,             // C002 ldx #$40
        0x8E, 0x17, 0x40,       // C004 stx $4017   (APU frame IRQ off)
        0xA2, 0xFF,             // C007 ldx #$ff
        0x9A,                   // C009 txs
        0xE8,                   // C00A inx         (x = 0)
        0x8E, 0x00, 0x20,       // C00B stx $2000   (NMI off)
        0x8E, 0x01, 0x20,       // C00E stx $2001   (rendering off)
        0x86, 0x00,             // C011 stx $00     (A was up)
        // main:
        0x2C, 0x02, 0x20,       // C013 bit $2002
        0x10, 0xFB,             // C016 bpl main    (wait for vblank)
        0xA9, 0x01,             // C018 lda #1
        0x8D, 0x16, 0x40,       // C01A sta $4016
        0xA9, 0x00,             // C01D lda #0
        0x8D, 0x16, 0x40,       // C01F sta $4016
        0xAD, 0x16, 0x40,       // C022 lda $4016   (A)
        0x29, 0x03,             // C025 and #3
        0x85, 0x01,             // C027 sta $01     (A now)
        0xF0, 0x07,             // C029 beq keep    (up: nothing to do)
        0xA5, 0x00,             // C02B lda $00
        0xD0, 0x03,             // C02D bne keep    (still held from last frame)
        0xEE, 0x00, 0x60,       // C02F inc $6000   (the "save")
        // keep:
        0xA5, 0x01,             // C032 lda $01
        0x85, 0x00,             // C034 sta $00
        0x4C, 0x13, 0xC0,       // C036 jmp main
        // nmi / irq:
        0x40,                   // C039 rti
    ];
    const prg = new Uint8Array(0x4000).fill(0xEA);
    prg.set(code, 0);
    const vector = (offset: number, addr: number) => {
        prg[offset] = addr & 0xff;
        prg[offset + 1] = addr >> 8;
    };
    vector(0x3ffa, 0xc039); // NMI
    vector(0x3ffc, 0xc000); // RESET
    vector(0x3ffe, 0xc039); // IRQ
    // 1 x 16 KiB PRG, 1 x 8 KiB CHR, mapper 0, battery-backed PRG RAM
    const header = new Uint8Array([0x4e, 0x45, 0x53, 0x1a, 1, 1, 0x02, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const rom = new Uint8Array(header.length + prg.length + 0x2000);
    rom.set(header, 0);
    rom.set(prg, header.length);
    return rom;
}
