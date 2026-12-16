# Usage: python3 -I dis.py <elf> <start> <end>   (vaddr == file offset); resolves PC-relative strings and PLT calls
import sys, capstone, subprocess, re
f, a, b = sys.argv[1], int(sys.argv[2], 16), int(sys.argv[3], 16)
data = open(f, 'rb').read()
# PLT stub address -> symbol, from relocations (stubs are 12 bytes, in .rel.plt order)
plt = {}
out = subprocess.run(['readelf', '-r', '-W', '-S', f], capture_output=True, text=True).stdout
m = re.search(r'\.plt\s+PROGBITS\s+([0-9a-f]+)', out); base = int(m.group(1), 16) + 20
sec = out.split("'.rel.plt'")[1] if "'.rel.plt'" in out else ''
for k, line in enumerate(l for l in sec.splitlines() if 'JUMP_SLOT' in l):
    plt[base + 12 * k] = line.split()[-1].split('@')[0]
md = capstone.Cs(capstone.CS_ARCH_ARM, capstone.CS_MODE_ARM); md.skipdata = True
regs = {}
def cstr(p):
    e = data.find(b'\0', p, p + 80); s = data[p:e]
    return repr(s.decode('latin-1')) if e > p and all(32 <= c < 127 or c in (9, 10) for c in s) else None
for ins in md.disasm(data[a:b], a):
    note = ''
    mm = re.match(r'(r\d+|ip|lr), \[pc, #(-?0x[0-9a-f]+|-?\d+)\]$', ins.op_str)
    if ins.mnemonic == 'ldr' and mm:
        lit = ins.address + 8 + int(mm.group(2), 0); regs[mm.group(1)] = int.from_bytes(data[lit:lit+4], 'little'); note = '=' + hex(regs[mm.group(1)])
    mm = re.match(r'(r\d+), pc, (r\d+)$', ins.op_str)
    if ins.mnemonic == 'add' and mm and mm.group(2) in regs:
        t = (regs[mm.group(2)] + ins.address + 8) & 0xffffffff; s = cstr(t); note = hex(t) + (' ' + s if s else '')
    if ins.mnemonic in ('bl', 'b', 'blx') and ins.op_str.startswith('#'):
        t = int(ins.op_str[1:], 0); note = plt.get(t, '')
    print('%08x  %-6s %-28s %s' % (ins.address, ins.mnemonic, ins.op_str, note))
