# Usage: python3 -I callers.py <elf> <text_off> <text_size> <target...>: ARM bl/b callers
import sys, numpy as np
f, off, size = sys.argv[1], int(sys.argv[2], 16), int(sys.argv[3], 16)
data = open(f, 'rb').read(); w = np.frombuffer(data[off:off + size - size % 4], dtype='<u4')
addr = off + 4 * np.arange(len(w), dtype=np.int64)
br = (w & 0x0E000000) == 0x0A000000
imm = (w & 0xFFFFFF).astype(np.int64); imm = np.where(imm & 0x800000, imm - 0x1000000, imm)
tgt = addr + 8 + imm * 4
for t in sys.argv[4:]:
    for i in np.nonzero(br & (tgt == int(t, 16)))[0]: print(t, 'called from', hex(int(addr[i])))
