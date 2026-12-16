# Usage: python3 -I xref.py <arm elf> <text_off> <text_size> <target addrs...>
# Finds ARM-mode "ldr rX,[pc,#n] ... add rX,pc,rX" pairs whose result is a target address.
# Assumes vaddr == file offset (true for the TV's libxul).
import sys, numpy as np
f, off, size = sys.argv[1], int(sys.argv[2], 16), int(sys.argv[3], 16)
targets = set(int(a, 16) for a in sys.argv[4:])
data = open(f, 'rb').read()
w = np.frombuffer(data[off:off + size - size % 4], dtype='<u4')
addr = off + 4 * np.arange(len(w), dtype=np.int64)
ldr = (w & 0x0F7F0000) == 0x051F0000
add = (w & 0x0FEF0FF0) == 0x008F0000
for i in np.nonzero(add)[0]:
    rm = int(w[i]) & 15
    for j in range(i - 1, max(i - 24, -1), -1):
        if ldr[j] and ((int(w[j]) >> 12) & 15) == rm:
            imm = int(w[j]) & 0xFFF
            lit = int(addr[j]) + 8 + (imm if (int(w[j]) >> 23) & 1 else -imm)
            if not (off <= lit < off + size): break
            val = int.from_bytes(data[lit:lit + 4], 'little')
            tgt = (val + int(addr[i]) + 8) & 0xFFFFFFFF
            if tgt in targets: print(hex(tgt), 'used at', hex(int(addr[i])))
            break
