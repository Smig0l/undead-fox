/*
 * tvabi: run Panasonic's FreeBSD 9.3/ARM userland (32-bit time_t) on a stock
 * FreeBSD armv7 kernel (64-bit time_t). Preload it in front of the TV's libc:
 *   env LD_PRELOAD=/tvabi.so chroot /tv <program>
 * Each wrapper calls libc's own syscall stub (found with RTLD_NEXT) with a
 * buffer in the kernel's layout, and converts between the two layouts.
 * Built freestanding: no headers, the structures are spelled out below.
 */
typedef int i32; typedef unsigned int u32; typedef long long i64; typedef unsigned short u16;
typedef unsigned int size_t;
#define NULL ((void *)0)
#define RTLD_NEXT ((void *)-1)
extern void *dlsym(void *, const char *);
extern int *__error(void);
extern long __sys_write(int, const void *, size_t);

/* ---------- layouts: 32 = the TV's, k = the kernel's ---------- */
struct ts32 { i32 s, ns; };
struct tsk  { i64 s; i32 ns; i32 pad; };
struct tv32 { i32 s, us; };
struct tvk  { i64 s; i32 us; i32 pad; };

struct stat32 {           /* 96 bytes */
  u32 dev, ino; u16 mode, nlink; u32 uid, gid, rdev;
  struct ts32 atim, mtim, ctim;
  i64 size, blocks; u32 blksize, flags, gen; i32 lspare;
  struct ts32 birthtim; u32 pad[2];
};
struct statk {            /* freebsd11_stat with 64-bit time_t: 120 bytes */
  u32 dev, ino; u16 mode, nlink; u32 uid, gid, rdev;
  struct tsk atim, mtim, ctim;
  i64 size, blocks; u32 blksize, flags, gen; i32 lspare;
  struct tsk birthtim;
};
struct rusage32 { struct tv32 ut, st; i32 rest[14]; };
struct rusagek  { struct tvk ut, st; i32 rest[14]; };
struct itv32 { struct tv32 interval, value; };
struct itvk  { struct tvk interval, value; };
struct its32 { struct ts32 interval, value; };
struct itsk  { struct tsk interval, value; };
struct umtxtime32 { struct ts32 t; u32 flags, clockid; };
struct umtxtimek  { struct tsk t; u32 flags, clockid; u32 pad; };
struct wrusage32 { struct rusage32 self, children; };
struct wrusagek  { struct rusagek self, children; };

typedef char check1[sizeof(struct stat32) == 96 ? 1 : -1];
typedef char check2[sizeof(struct statk) == 120 ? 1 : -1];
typedef char check3[sizeof(struct rusagek) == 88 ? 1 : -1];

static void ts_in(const struct ts32 *a, struct tsk *b) { b->s = a->s; b->ns = a->ns; b->pad = 0; }
static void ts_out(const struct tsk *a, struct ts32 *b) { b->s = (i32)a->s; b->ns = a->ns; }
static void tv_in(const struct tv32 *a, struct tvk *b) { b->s = a->s; b->us = a->us; b->pad = 0; }
static void tv_out(const struct tvk *a, struct tv32 *b) { b->s = (i32)a->s; b->us = a->us; }
static void ru_out(const struct rusagek *a, struct rusage32 *b) {
  int i; tv_out(&a->ut, &b->ut); tv_out(&a->st, &b->st);
  for (i = 0; i < 14; i++) { b->rest[i] = a->rest[i]; }
}
static void st_out(const struct statk *a, struct stat32 *b) {
  b->dev = a->dev; b->ino = a->ino; b->mode = a->mode; b->nlink = a->nlink;
  b->uid = a->uid; b->gid = a->gid; b->rdev = a->rdev;
  ts_out(&a->atim, &b->atim); ts_out(&a->mtim, &b->mtim); ts_out(&a->ctim, &b->ctim);
  b->size = a->size; b->blocks = a->blocks; b->blksize = a->blksize; b->flags = a->flags;
  b->gen = a->gen; b->lspare = a->lspare; ts_out(&a->birthtim, &b->birthtim);
  b->pad[0] = b->pad[1] = 0;
}

static void say(const char *s) { size_t n = 0; while (s[n]) { n++; } __sys_write(2, s, n); }

static void *next(const char *name) {
  void *p = dlsym(RTLD_NEXT, name);
  if (!p) { say("tvabi: missing "); say(name); say("\n"); }
  return p;
}
#define REAL(type, name) static __typeof__(type) real; if (!real) { real = (__typeof__(type))next(name); }
/* name, _name and __sys_name all go to one wrapper. */
#define ALIASES(fn, a, b, c) \
  __attribute__((alias(#fn))) __typeof__(fn) a; \
  __attribute__((alias(#fn))) __typeof__(fn) b; \
  __attribute__((alias(#fn))) __typeof__(fn) c;

/* ---------- stat family ---------- */
static int w_stat(const char *p, struct stat32 *sb) {
  REAL(int (*)(const char *, struct statk *), "__sys_stat");
  struct statk k; int r = real(p, &k); if (r == 0) { st_out(&k, sb); } return r;
}
ALIASES(w_stat, stat, _stat, __sys_stat)
static int w_lstat(const char *p, struct stat32 *sb) {
  REAL(int (*)(const char *, struct statk *), "__sys_lstat");
  struct statk k; int r = real(p, &k); if (r == 0) { st_out(&k, sb); } return r;
}
ALIASES(w_lstat, lstat, _lstat, __sys_lstat)
static int w_fstat(int fd, struct stat32 *sb) {
  REAL(int (*)(int, struct statk *), "__sys_fstat");
  struct statk k; int r = real(fd, &k); if (r == 0) { st_out(&k, sb); } return r;
}
ALIASES(w_fstat, fstat, _fstat, __sys_fstat)
static int w_fhstat(const void *fh, struct stat32 *sb) {
  REAL(int (*)(const void *, struct statk *), "__sys_fhstat");
  struct statk k; int r = real(fh, &k); if (r == 0) { st_out(&k, sb); } return r;
}
ALIASES(w_fhstat, fhstat, _fhstat, __sys_fhstat)
int fstatat(int fd, const char *p, struct stat32 *sb, int flag) {
  REAL(int (*)(int, const char *, struct statk *, int), "fstatat");
  struct statk k; int r = real(fd, p, &k, flag); if (r == 0) { st_out(&k, sb); } return r;
}

/* ---------- clocks and sleeping ---------- */
static int w_gettimeofday(struct tv32 *tp, void *tz) {
  REAL(int (*)(struct tvk *, void *), "__sys_gettimeofday");
  struct tvk k; int r = real(tp ? &k : NULL, tz); if (r == 0 && tp) { tv_out(&k, tp); } return r;
}
ALIASES(w_gettimeofday, gettimeofday, _gettimeofday, __sys_gettimeofday)
static int w_clock_gettime(int id, struct ts32 *tp) {
  REAL(int (*)(int, struct tsk *), "__sys_clock_gettime");
  struct tsk k; int r = real(id, &k); if (r == 0 && tp) { ts_out(&k, tp); } return r;
}
ALIASES(w_clock_gettime, clock_gettime, _clock_gettime, __sys_clock_gettime)
static int w_clock_getres(int id, struct ts32 *tp) {
  REAL(int (*)(int, struct tsk *), "__sys_clock_getres");
  struct tsk k; int r = real(id, tp ? &k : NULL); if (r == 0 && tp) { ts_out(&k, tp); } return r;
}
ALIASES(w_clock_getres, clock_getres, _clock_getres, __sys_clock_getres)
static int w_nanosleep(const struct ts32 *rq, struct ts32 *rm) {
  REAL(int (*)(const struct tsk *, struct tsk *), "__sys_nanosleep");
  struct tsk a, b; if (rq) { ts_in(rq, &a); }
  int r = real(rq ? &a : NULL, rm ? &b : NULL);
  if (rm && (r == 0 || *__error() == 4 /* EINTR */)) { ts_out(&b, rm); }
  return r;
}
ALIASES(w_nanosleep, nanosleep, _nanosleep, __sys_nanosleep)
static int w_sched_rr(int pid, struct ts32 *tp) {
  REAL(int (*)(int, struct tsk *), "__sys_sched_rr_get_interval");
  struct tsk k; int r = real(pid, &k); if (r == 0 && tp) { ts_out(&k, tp); } return r;
}
ALIASES(w_sched_rr, sched_rr_get_interval, _sched_rr_get_interval, __sys_sched_rr_get_interval)

/* ---------- waiting for events ---------- */
static int w_select(int n, void *r_, void *w, void *e, struct tv32 *t) {
  REAL(int (*)(int, void *, void *, void *, struct tvk *), "__sys_select");
  struct tvk k; if (t) { tv_in(t, &k); } return real(n, r_, w, e, t ? &k : NULL);
}
ALIASES(w_select, select, _select, __sys_select)
static int w_pselect(int n, void *r_, void *w, void *e, const struct ts32 *t, const void *m) {
  REAL(int (*)(int, void *, void *, void *, struct tsk *, const void *), "__sys_pselect");
  struct tsk k; if (t) { ts_in(t, &k); } return real(n, r_, w, e, t ? &k : NULL, m);
}
ALIASES(w_pselect, pselect, _pselect, __sys_pselect)
static int w_kevent(int kq, const void *ch, int nch, void *ev, int nev, const struct ts32 *t) {
  REAL(int (*)(int, const void *, int, void *, int, struct tsk *), "__sys_kevent");
  struct tsk k; if (t) { ts_in(t, &k); } return real(kq, ch, nch, ev, nev, t ? &k : NULL);
}
ALIASES(w_kevent, kevent, _kevent, __sys_kevent)
static int w_sigtimedwait(const void *set, void *info, const struct ts32 *t) {
  REAL(int (*)(const void *, void *, struct tsk *), "__sys_sigtimedwait");
  struct tsk k; if (t) { ts_in(t, &k); } return real(set, info, t ? &k : NULL);
}
ALIASES(w_sigtimedwait, sigtimedwait, _sigtimedwait, __sys_sigtimedwait)
static int w_ksem_timedwait(long id, const struct ts32 *t) {
  REAL(int (*)(long, struct tsk *), "__sys_ksem_timedwait");
  struct tsk k; if (t) { ts_in(t, &k); } return real(id, t ? &k : NULL);
}
ALIASES(w_ksem_timedwait, ksem_timedwait, _ksem_timedwait, __sys_ksem_timedwait)
static int w_thr_suspend(const struct ts32 *t) {
  REAL(int (*)(struct tsk *), "__sys_thr_suspend");
  struct tsk k; if (t) { ts_in(t, &k); } return real(t ? &k : NULL);
}
ALIASES(w_thr_suspend, thr_suspend, _thr_suspend, __sys_thr_suspend)
static int w_aio_suspend(const void *l, int n, const struct ts32 *t) {
  REAL(int (*)(const void *, int, struct tsk *), "__sys_aio_suspend");
  struct tsk k; if (t) { ts_in(t, &k); } return real(l, n, t ? &k : NULL);
}
ALIASES(w_aio_suspend, aio_suspend, _aio_suspend, __sys_aio_suspend)
static long w_aio_waitcomplete(void **cb, struct ts32 *t) {
  REAL(long (*)(void **, struct tsk *), "__sys_aio_waitcomplete");
  struct tsk k; if (t) { ts_in(t, &k); } return real(cb, t ? &k : NULL);
}
ALIASES(w_aio_waitcomplete, aio_waitcomplete, _aio_waitcomplete, __sys_aio_waitcomplete)
static int w_kmq_send(int d, const char *m, size_t l, unsigned p, const struct ts32 *t) {
  REAL(int (*)(int, const char *, size_t, unsigned, struct tsk *), "__sys_kmq_timedsend");
  struct tsk k; if (t) { ts_in(t, &k); } return real(d, m, l, p, t ? &k : NULL);
}
ALIASES(w_kmq_send, kmq_timedsend, _kmq_timedsend, __sys_kmq_timedsend)
static int w_kmq_recv(int d, char *m, size_t l, unsigned *p, const struct ts32 *t) {
  REAL(int (*)(int, char *, size_t, unsigned *, struct tsk *), "__sys_kmq_timedreceive");
  struct tsk k; if (t) { ts_in(t, &k); } return real(d, m, l, p, t ? &k : NULL);
}
ALIASES(w_kmq_recv, kmq_timedreceive, _kmq_timedreceive, __sys_kmq_timedreceive)

/* Thread locks. Ops whose uaddr2 is a timeout; uaddr1 is its size, except for CV_WAIT. */
static int w_umtx_op(void *obj, int op, unsigned long val, void *a1, void *a2) {
  REAL(int (*)(void *, int, unsigned long, void *, void *), "__sys__umtx_op");
  struct umtxtimek ut; struct tsk ts;
  if (a2) switch (op) {
    case 8: /* CV_WAIT: a1 is the mutex, a2 a timespec */
      ts_in((const struct ts32 *)a2, &ts); return real(obj, op, val, a1, &ts);
    case 0: case 2: case 5: case 11: case 12: case 13: case 15: case 17: case 19:
      if ((unsigned long)a1 > sizeof(struct ts32)) {
        const struct umtxtime32 *u = (const struct umtxtime32 *)a2;
        ts_in(&u->t, &ut.t); ut.flags = u->flags; ut.clockid = u->clockid; ut.pad = 0;
        return real(obj, op, val, (void *)sizeof(ut), &ut);
      }
      ts_in((const struct ts32 *)a2, &ts);
      return real(obj, op, val, (void *)sizeof(ts), &ts);
  }
  return real(obj, op, val, a1, a2);
}
ALIASES(w_umtx_op, _umtx_op, __umtx_op, __sys__umtx_op)

/* ---------- process accounting and timers ---------- */
static int w_getrusage(int who, struct rusage32 *ru) {
  REAL(int (*)(int, struct rusagek *), "__sys_getrusage");
  struct rusagek k; int r = real(who, &k); if (r == 0 && ru) { ru_out(&k, ru); } return r;
}
ALIASES(w_getrusage, getrusage, _getrusage, __sys_getrusage)
static int w_wait4(int pid, int *st, int opt, struct rusage32 *ru) {
  REAL(int (*)(int, int *, int, struct rusagek *), "__sys_wait4");
  struct rusagek k; int r = real(pid, st, opt, ru ? &k : NULL); if (r > 0 && ru) { ru_out(&k, ru); } return r;
}
ALIASES(w_wait4, wait4, _wait4, __sys_wait4)
static int w_wait6(int idtype, i64 id, int *st, int opt, struct wrusage32 *wr, void *info) {
  REAL(int (*)(int, i64, int *, int, struct wrusagek *, void *), "__sys_wait6");
  struct wrusagek k; int r = real(idtype, id, st, opt, wr ? &k : NULL, info);
  if (r > 0 && wr) { ru_out(&k.self, &wr->self); ru_out(&k.children, &wr->children); }
  return r;
}
ALIASES(w_wait6, wait6, _wait6, __sys_wait6)
static int w_getitimer(int which, struct itv32 *v) {
  REAL(int (*)(int, struct itvk *), "__sys_getitimer");
  struct itvk k; int r = real(which, &k);
  if (r == 0 && v) { tv_out(&k.interval, &v->interval); tv_out(&k.value, &v->value); } return r;
}
ALIASES(w_getitimer, getitimer, _getitimer, __sys_getitimer)
static int w_setitimer(int which, const struct itv32 *v, struct itv32 *o) {
  REAL(int (*)(int, struct itvk *, struct itvk *), "__sys_setitimer");
  struct itvk a, b; if (v) { tv_in(&v->interval, &a.interval); tv_in(&v->value, &a.value); }
  int r = real(which, v ? &a : NULL, o ? &b : NULL);
  if (r == 0 && o) { tv_out(&b.interval, &o->interval); tv_out(&b.value, &o->value); } return r;
}
ALIASES(w_setitimer, setitimer, _setitimer, __sys_setitimer)
static int w_ktimer_settime(int id, int fl, const struct its32 *v, struct its32 *o) {
  REAL(int (*)(int, int, struct itsk *, struct itsk *), "__sys_ktimer_settime");
  struct itsk a, b; if (v) { ts_in(&v->interval, &a.interval); ts_in(&v->value, &a.value); }
  int r = real(id, fl, v ? &a : NULL, o ? &b : NULL);
  if (r == 0 && o) { ts_out(&b.interval, &o->interval); ts_out(&b.value, &o->value); } return r;
}
ALIASES(w_ktimer_settime, ktimer_settime, _ktimer_settime, __sys_ktimer_settime)
static int w_ktimer_gettime(int id, struct its32 *v) {
  REAL(int (*)(int, struct itsk *), "__sys_ktimer_gettime");
  struct itsk k; int r = real(id, &k);
  if (r == 0 && v) { ts_out(&k.interval, &v->interval); ts_out(&k.value, &v->value); } return r;
}
ALIASES(w_ktimer_gettime, ktimer_gettime, _ktimer_gettime, __sys_ktimer_gettime)

/* ---------- file times ---------- */
#define UTIMES(fn, sys, T) \
  static int fn(T a, const struct tv32 *t) { \
    REAL(int (*)(T, struct tvk *), sys); \
    struct tvk k[2]; if (t) { tv_in(&t[0], &k[0]); tv_in(&t[1], &k[1]); } \
    return real(a, t ? k : NULL); }
UTIMES(w_utimes, "__sys_utimes", const char *)
ALIASES(w_utimes, utimes, _utimes, __sys_utimes)
UTIMES(w_lutimes, "__sys_lutimes", const char *)
ALIASES(w_lutimes, lutimes, _lutimes, __sys_lutimes)
UTIMES(w_futimes, "__sys_futimes", int)
ALIASES(w_futimes, futimes, _futimes, __sys_futimes)
int futimesat(int fd, const char *p, const struct tv32 *t) {
  REAL(int (*)(int, const char *, struct tvk *), "futimesat");
  struct tvk k[2]; if (t) { tv_in(&t[0], &k[0]); tv_in(&t[1], &k[1]); }
  return real(fd, p, t ? k : NULL);
}

/* ---------- sysctl: kern.boottime is a timeval ---------- */
static int w_sysctl(const int *name, u32 n, void *old, size_t *oldlen, const void *nw, size_t newlen) {
  REAL(int (*)(const int *, u32, void *, size_t *, const void *, size_t), "__sys___sysctl");
  if (n == 2 && name[0] == 1 && name[1] == 21 && oldlen) {
    struct tvk k; size_t l = sizeof(k);
    int r = real(name, n, old ? &k : NULL, &l, nw, newlen);
    if (r == 0 && old) {
      if (*oldlen < sizeof(struct tv32)) { *__error() = 12; return -1; }
      tv_out(&k, (struct tv32 *)old);
    }
    *oldlen = sizeof(struct tv32);
    return r;
  }
  return real(name, n, old, oldlen, nw, newlen);
}
ALIASES(w_sysctl, __sysctl, ___sysctl, __sys___sysctl)

/* ---------- fake TV devices ----------
 * The TV's libxul opens Panasonic's graphics drivers directly. These fakes
 * accept the open, back the descriptor with anonymous shared memory so mmap
 * works, and log every ioctl. Answers that the code checks are added in
 * fake_ioctl as they are found. TVABI_QUIET=1 turns the log off.
 */
extern int shm_open(const char *, int, int);
extern int ftruncate(int, i64);
extern char *getenv(const char *);
#define SHM_ANON ((const char *)1)
#define MAX_FD 4096
#define FAKE_SIZE (256u << 20)   /* sparse */

static const char *const FAKE_PREFIX[] = { "/dev/recs", "/dev/genfb", "/dev/cnode_", NULL };
static const char *fake_name[MAX_FD];
static int quiet = -1;

static int starts(const char *s, const char *p) { while (*p) { if (*s++ != *p++) { return 0; } } return 1; }
static int is_fake(int fd) { return fd >= 0 && fd < MAX_FD && fake_name[fd]; }

static void hex(unsigned long v) {
  char b[11]; int i; b[0] = '0'; b[1] = 'x';
  for (i = 0; i < 8; i++) { b[2 + i] = "0123456789abcdef"[(v >> (28 - 4 * i)) & 15]; }
  b[10] = 0; say(b);
}
static void dec(long v) {
  char b[12]; int i = 11; unsigned long u = v < 0 ? -v : v; b[i] = 0;
  do { b[--i] = '0' + u % 10; u /= 10; } while (u);
  if (v < 0) { b[--i] = '-'; } say(b + i);
}
static void words(const void *p, unsigned n) {
  const u32 *w = (const u32 *)p; unsigned i;
  for (i = 0; i < n / 4 && i < 16; i++) { say(" "); hex(w[i]); }
}
static int log_on(void) {
  if (quiet < 0) { const char *q = getenv("TVABI_QUIET"); quiet = q && *q == '1'; }
  return !quiet;
}

/* ---------- fake video path: TVABI_DECODERS=<n> ----------
 * Lets Gecko set up a hardware decoder, so a MediaSource takes data. Nothing is
 * decoded: the data is thrown away, no event ever comes and the clock stays at 0.
 * Opening /dev/dtv/video0 and calling ioctl 'v' 1 gives a decoder's number, which is
 * then opened as /dev/dtv/video<number>; audio ('a' 1) and stream ('s' 1) work the
 * same way. Each process gets at most <n> video decoders at a time, and then
 * number -1, which Gecko takes as "none free". How many the TV has isn't known.
 * Gecko waits for events on these descriptors, so they are pipes that stay silent.
 * Without TVABI_DECODERS there is no decoder: these devices don't exist.
 */
static const char *const AV_PREFIX[] = { "/dev/tube_gen", "/dev/dtv/video", "/dev/dtv/audio",
  "/dev/dtv/stream", "/dev/dtv/aterm", NULL };
extern int pipe(int *);
static int av_peer[MAX_FD];           /* the pipe's other end */
static int av_videos;                 /* video decoders in use */
static int av_next;

static int av_limit(void) {
  static int n = -1;
  if (n < 0) { const char *v = getenv("TVABI_DECODERS"); n = v && *v >= '0' && *v <= '9' ? *v - '0' : 0; }
  return n;
}
static int is_av(const char *path) {
  int i;
  for (i = 0; AV_PREFIX[i]; i++) { if (starts(path, AV_PREFIX[i])) { return 1; } }
  return 0;
}
/* A decoder, not the control device video0. */
static int is_decoder(const char *path) { return starts(path, "/dev/dtv/video") && path[14] != '0'; }
static void av_say(const char *what, const char *dev) {
  say("tvabi: av "); say(what); say(" "); say(dev); say(" decoders="); dec(av_videos); say("\n");
}

/* Returns 1 if handled, with the result in *ret. */
static int fake_ioctl(const char *dev, unsigned long cmd, void *arg, int *ret) {
  *ret = 0;
  if (!is_av(dev)) { return 1; }
  i32 *out = (i32 *)arg;
  switch ((u32)cmd) {
    case 0xc12c7601u:                 /* video: get a decoder */
      out[0] = av_videos < av_limit() ? 1 + __sync_fetch_and_add(&av_next, 1) % 9 : -1;
      if (out[0] < 0) { av_say("no free decoder", dev); }
      break;
    case 0xc0e06101u: case 0xc0787301u:   /* audio, stream: get one */
      out[0] = 1; break;
    case 0xc0106102u: out[1] = out[0]; break;       /* aterm: get one */
    case 0x40f87402u: out[0] = 1 + __sync_fetch_and_add(&av_next, 1); break;  /* tube: its id */
    default: break;
  }
  return 1;
}

static void hook_screen(void);
static void guard_append(void);
static char av_name[MAX_FD][32];
static int real_close(int fd) { REAL(int (*)(int), "__sys_close"); return real(fd); }
static int w_open(const char *path, int flags, int mode) {
  REAL(int (*)(const char *, int, int), "__sys_open");
  int i;
  if (path && starts(path, "/dev/tube_gen")) { guard_append(); }
  if (path && av_limit() && is_av(path)) {
    int p[2];
    if (pipe(p)) { return -1; }
    if (p[0] >= MAX_FD || p[1] >= MAX_FD) { real_close(p[0]); real_close(p[1]); *__error() = 24 /* EMFILE */; return -1; }
    for (i = 0; i < 31 && path[i]; i++) { av_name[p[0]][i] = path[i]; }
    av_name[p[0]][i] = 0;
    av_peer[p[0]] = p[1];
    if (is_decoder(path)) { __sync_fetch_and_add(&av_videos, 1); av_say("open", path); }
    fake_name[p[0]] = av_name[p[0]];
    return p[0];
  }
  for (i = 0; path && FAKE_PREFIX[i]; i++) {
    if (!starts(path, FAKE_PREFIX[i])) { continue; }
    hook_screen();
    int fd = shm_open(SHM_ANON, 2 /* O_RDWR */, 0600);
    if (fd < 0 || fd >= MAX_FD) { return real(path, flags, mode); }
    ftruncate(fd, FAKE_SIZE);
    /* the path stays valid: callers pass literals or long-lived buffers, copy to be safe */
    static char names[64][32]; static int used;
    char *n = names[used++ & 63]; int j; for (j = 0; j < 31 && path[j]; j++) { n[j] = path[j]; } n[j] = 0;
    fake_name[fd] = n;
    if (log_on()) { say("tvabi: open "); say(n); say(" -> fake fd "); dec(fd); say("\n"); }
    return fd;
  }
  return real(path, flags, mode);
}
ALIASES(w_open, open, _open, __sys_open)

static int w_close(int fd) {
  REAL(int (*)(int), "__sys_close");
  if (is_fake(fd)) {
    if (log_on()) { say("tvabi: close "); say(fake_name[fd]); say("\n"); }
    if (is_av(fake_name[fd])) {
      if (is_decoder(fake_name[fd])) { __sync_fetch_and_sub(&av_videos, 1); av_say("close", fake_name[fd]); }
      real(av_peer[fd]);
    }
    fake_name[fd] = NULL;
  }
  return real(fd);
}
ALIASES(w_close, close, _close, __sys_close)

static int w_ioctl(int fd, unsigned long cmd, void *arg) {
  REAL(int (*)(int, unsigned long, void *), "__sys_ioctl");
  int ret;
  if (!is_fake(fd)) { return real(fd, cmd, arg); }
  unsigned len = (cmd >> 16) & 0x1fff;
  if (log_on()) {
    say("tvabi: ioctl "); say(fake_name[fd]); say(" cmd="); hex(cmd);
    say(" '"); char g[2] = { (char)((cmd >> 8) & 0xff), 0 }; say(g); say("' nr="); dec(cmd & 0xff);
    say(" len="); dec(len); say((cmd & 0x80000000) ? " in" : ""); say((cmd & 0x40000000) ? " out" : "");
    if (arg && len) { say(" arg:"); words(arg, len); }
    say("\n");
  }
  fake_ioctl(fake_name[fd], cmd, arg, &ret);
  return ret;
}
ALIASES(w_ioctl, ioctl, _ioctl, __sys_ioctl)

/* Media data written to the fake stream device is dropped. */
static long w_write(int fd, const void *buf, size_t n) {
  REAL(long (*)(int, const void *, size_t), "__sys_write");
  if (is_fake(fd) && is_av(fake_name[fd])) { return (long)n; }
  return real(fd, buf, n);
}
__attribute__((alias("w_write"))) __typeof__(w_write) write;
__attribute__((alias("w_write"))) __typeof__(w_write) _write;

static void *w_mmap(void *addr, size_t len, int prot, int flags, int fd, i64 off) {
  REAL(void *(*)(void *, size_t, int, int, int, i64), "mmap");
  if (!is_fake(fd)) { return real(addr, len, prot, flags, fd, off); }
  i64 size = off + len;
  if (size > FAKE_SIZE) { ftruncate(fd, size); }
  void *p = real(addr, len, prot, flags, fd, off);
  if (log_on()) { say("tvabi: mmap "); say(fake_name[fd]); say(" off="); hex((unsigned long)off);
    say(" len="); hex(len); say(" -> "); hex((unsigned long)p); say("\n"); }
  return p;
}
__attribute__((alias("w_mmap"))) __typeof__(w_mmap) mmap;

/* ---------- the QEMU screen: TVABI_FB=<framebuffer>,<registers> ----------
 * Gecko's software compositor asks the window for something to draw on
 * (nsIWidget::StartRemoteDrawing) and drops the frame when it gets nothing, which
 * is what Panasonic's nsWindow returns: on the TV the GPU path is used instead.
 * Here both calls around a frame are replaced in nsWindow's vtable: the first hands
 * out a DrawTarget over a buffer, the second copies the rows that changed to QEMU's
 * bochs-display. Its two memory ranges (physical addresses, hex, from pciconf) are
 * reached through /dev/mem, so the kernel needs no display driver.
 * The USB keyboard is read from /dev/input and passed to libxul's own notifyKey and
 * notifyKeyboard, which the TV's remote goes through too.
 * The offsets are those of the CX750 firmware 3.252; other builds are left alone.
 */
extern void *dlopen(const char *, int);
extern int memcmp(const void *, const void *, size_t);
extern void *memcpy(void *, const void *, size_t);
extern unsigned long strtoul(const char *, char **, int);
extern int mprotect(void *, size_t, int);
extern int poll(void *, u32, int);
extern long __sys_read(int, void *, size_t);
#define SCR_W 1920
#define SCR_H 1080
#define SCR_SIZE (SCR_W * SCR_H * 4)
#define XUL_VTABLE 0x23bdee0u      /* _ZTV8nsWindow */
#define XUL_START_STUB 0xfd3f88u   /* what StartRemoteDrawing points to: "return null" */
#define XUL_DT_FOR_DATA 0x811c50u  /* gfx::Factory::CreateDrawTargetForData */
#define SLOT_START (8 + 0x110)
#define SLOT_END (8 + 0x114)

static int real_open(const char *path, int flags) {
  REAL(int (*)(const char *, int, int), "__sys_open");
  return real(path, flags, 0);
}
static void *real_mmap(size_t len, int flags, int fd, i64 off) {
  REAL(void *(*)(void *, size_t, int, int, int, i64), "mmap");
  return real(NULL, len, 3 /* RW */, flags, fd, off);
}

static u32 xul;                       /* libxul's load address */
static void *xul_handle;
static char *scr_buf, *scr_last;      /* what Gecko draws on; what the screen shows */
static char *scr_fb;

static void (*notify_key)(int code, int down, int repeat, int flag);
static void (*notify_keyboard)(int mods, int sym, int unused, int down, int keysym, int repeat);

struct input_event_k { i64 s; i32 us, pad; u16 type, code; i32 value; };
struct pollfd_ { int fd; short events, revents; };

/* Keys of the TV's remote: evdev code, code in the TV's keysym_table (libtvsh). */
static const u16 REMOTE[][2] = {
  { 1, 0x2e }, { 14, 0x2e },                          /* Esc, Backspace: RETURN (Back) */
  { 28, 0x0d }, { 96, 0x0d }, { 103, 0x26 }, { 108, 0x28 }, { 105, 0x25 }, { 106, 0x27 },
  { 102, 0x24 },                                      /* Home: HOME */
  { 59, 0x24c }, { 60, 0x24d }, { 61, 0x24e }, { 62, 0x24f },   /* F1-F4: red green yellow blue */
  { 63, 0x2ca }, { 64, 0x26c }, { 65, 0x26f }, { 66, 0x267 },   /* F5-F8: APPS MENU OPTION INFO */
  { 67, 0xfa }, { 68, 0x13 }, { 87, 0x258 },                    /* F9-F11: PLAY PAUSE STOP */
  { 104, 0x204 }, { 109, 0x205 },                     /* Page Up/Down: CH_UP CH_DOWN */
  { 0, 0 }
};
static const char PLAIN[] = "\0\0" "1234567890-=\0\0" "qwertyuiop[]\0\0" "asdfghjkl;'`\0\\" "zxcvbnm,./\0\0\0 ";
static const char SHIFT[] = "\0\0" "!@#$%^&*()_+\0\0" "QWERTYUIOP{}\0\0" "ASDFGHJKL:\"~\0|" "ZXCVBNM<>?\0\0\0 ";
typedef char check4[sizeof(PLAIN) == 59 && sizeof(SHIFT) == 59 ? 1 : -1];

static void key_event(int code, int value) {
  static int shift; int i;
  if (code == 42 || code == 54) { shift = value != 0; return; }
  for (i = 0; REMOTE[i][0]; i++) {
    if (REMOTE[i][0] == code) { notify_key(REMOTE[i][1], value != 0, value == 2, 0); return; }
  }
  int c = code < 58 ? (shift ? SHIFT : PLAIN)[code] : 0;
  c |= 0x1000000;     /* a Unicode keysym: libxul ignores plain Latin ones */
  if (c & 0xff) { notify_keyboard(0, c, 0, value != 0, c, value == 2); }
}

static void *input_thread(void *unused) {
  REAL(int (*)(int, unsigned long, void *), "__sys_ioctl");
  struct pollfd_ pf[8]; int n = 0, i;
  (void)unused;
  for (i = 0; i < 8; i++) {
    char path[] = "/dev/input/event0"; path[16] = (char)('0' + i);
    int fd = real_open(path, 0), one = 1;
    if (fd < 0) { continue; }
    real(fd, 0x80044590UL, &one);   /* EVIOCGRAB: keep keys away from FreeBSD's console */
    pf[n].fd = fd; pf[n].events = 1; n++;
  }
  if (!n) { say("tvabi: no /dev/input devices: no keyboard\n"); return NULL; }
  while (poll(pf, n, -1) >= 0 || *__error() == 4) {
    for (i = 0; i < n; i++) {
      struct input_event_k ev[32]; long got, k;
      if (!(pf[i].revents & 1)) { continue; }
      got = __sys_read(pf[i].fd, ev, sizeof(ev)) / (long)sizeof(ev[0]);
      for (k = 0; k < got; k++) {
        if (ev[k].type == 1 && ev[k].code < 0x100) { key_event(ev[k].code, ev[k].value); }
      }
    }
  }
  return NULL;
}

static int screen_init(void) {
  char *e = getenv("TVABI_FB"), *end;
  int fd = real_open("/dev/mem", 2);
  if (fd < 0) { say("tvabi: can't open /dev/mem\n"); return 0; }
  u32 fb = strtoul(e, &end, 16), regs = *end == ',' ? strtoul(end + 1, NULL, 16) : 0;
  char *r = real_mmap(4096, 1, fd, regs);
  scr_fb = real_mmap(SCR_SIZE, 1, fd, fb);
  scr_buf = real_mmap(SCR_SIZE, 0x1002 /* ANON|PRIVATE */, -1, 0);
  scr_last = real_mmap(SCR_SIZE, 0x1002, -1, 0);
  if (!fb || !regs || r == (char *)-1 || scr_fb == (char *)-1 || scr_buf == (char *)-1 || scr_last == (char *)-1) {
    say("tvabi: can't map the screen\n"); scr_fb = NULL; return 0;
  }
  volatile u16 *d = (volatile u16 *)(r + 0x500);   /* Bochs VBE registers */
  d[4] = 0; d[1] = SCR_W; d[2] = SCR_H; d[3] = 32; d[6] = SCR_W; d[8] = 0; d[9] = 0; d[4] = 0x41;
  memcpy(scr_fb, scr_last, SCR_SIZE);
  say("tvabi: drawing on the QEMU screen\n");

  int (*create)(void *, const void *, void *(*)(void *), void *) =
    (__typeof__(create))dlsym(xul_handle, "pthread_create");
  void *t;
  notify_key = (__typeof__(notify_key))dlsym(xul_handle, "notifyKey");
  notify_keyboard = (__typeof__(notify_keyboard))dlsym(xul_handle, "notifyKeyboard");
  if (create && notify_key && notify_keyboard) { create(&t, NULL, input_thread, NULL); }
  return 1;
}

/* Returns a TemporaryRef<DrawTarget>: the pointer goes where the first argument points. */
static void *start_remote_drawing(void **ret, void *widget) {
  static int state;
  static const int size[2] = { SCR_W, SCR_H };
  (void)widget;
  if (!state) { state = screen_init() ? 1 : -1; }
  *ret = NULL;
  if (state > 0) {
    ((void (*)(void **, signed char, void *, const int *, int, signed char))(xul + XUL_DT_FOR_DATA))
      (ret, 4 /* cairo */, scr_buf, size, SCR_W * 4, 0 /* B8G8R8A8 */);
  }
  return ret;
}

static void end_remote_drawing(void *widget) {
  int y; (void)widget;
  for (y = 0; y < SCR_H; y++) {
    size_t o = (size_t)y * SCR_W * 4;
    if (memcmp(scr_buf + o, scr_last + o, SCR_W * 4)) {
      memcpy(scr_last + o, scr_buf + o, SCR_W * 4);
      memcpy(scr_fb + o, scr_last + o, SCR_W * 4);
    }
  }
}

/* Called when a TV device is opened: libxul does that, so it's loaded by then. */
static void hook_screen(void) {
  static int done; char *e;
  if (done) { return; }
  done = 1;
  if (!(e = getenv("TVABI_FB")) || !*e) { return; }
  xul_handle = dlopen("/usr/local/b2g/libxul.so", 0x2001 /* RTLD_NOLOAD | RTLD_LAZY */);
  char *vt = xul_handle ? dlsym(xul_handle, "_ZTV8nsWindow") : NULL;
  if (!vt) { done = 0; return; }
  xul = (u32)vt - XUL_VTABLE;
  if ((xul & 0xfff) || *(u32 *)(vt + SLOT_START) != xul + XUL_START_STUB
      || *(u32 *)(xul + XUL_DT_FOR_DATA) != 0xe92d4ff0) {
    say("tvabi: not the libxul this was made for, no screen\n"); return;
  }
  if (mprotect((void *)((u32)vt & ~0xfffu), 0x2000, 3)) { say("tvabi: mprotect failed, no screen\n"); return; }
  *(void **)(vt + SLOT_START) = (void *)start_remote_drawing;
  *(void **)(vt + SLOT_END) = (void *)end_remote_drawing;
}

/* ---------- no hardware video decoder: an error instead of a crash ----------
 * A media decoder that can't get a hardware video decoder (/dev/dtv/video0) makes Gecko
 * shut the MediaSource's track buffer down, and the next append calls through
 * its null mParentDecoder (docs/b2g-qemu.md, "yt-tv and the MSE crash"). This makes
 * TrackBuffer::AppendData return false for such a buffer, which Gecko reports to the
 * page as a decode error. Installed when the tube is first asked for, which is before
 * the decoder is, and so before the buffer is shut down. TVABI_NO_APPEND_GUARD=1
 * leaves the crash in.
 */
#define XUL_APPEND_DATA 0x116e540u    /* TrackBuffer::AppendData */
extern int sysarch(int, void *);
__attribute__((used, visibility("hidden"))) u32 append_data_rest;
extern void append_data_guard(void) __attribute__((visibility("hidden")));
__asm__(
  ".text\n.arm\n.p2align 2\n.hidden append_data_guard\n.globl append_data_guard\n"
  ".type append_data_guard,%function\nappend_data_guard:\n"
  "  ldr ip, [r0, #0x1c]\n"          /* mParentDecoder */
  "  cmp ip, #0\n"
  "  moveq r0, #0\n"
  "  bxeq lr\n"
  "  push {r4, r5, r6, r7, r8, r9, r10, r11, lr}\n"   /* the two instructions replaced */
  "  sub sp, sp, #0x44\n"
  "  ldr ip, 2f\n"
  "1: ldr pc, [pc, ip]\n"
  "2: .word append_data_rest - (1b + 8)\n");

static void guard_append(void) {
  static int done;
  if (done) { return; }
  done = 1;
  const char *off = getenv("TVABI_NO_APPEND_GUARD");
  if (off && *off == '1') { return; }
  void *h = dlopen("/usr/local/b2g/libxul.so", 0x2001 /* RTLD_NOLOAD | RTLD_LAZY */);
  char *vt = h ? dlsym(h, "_ZTV8nsWindow") : NULL;
  u32 *f = (u32 *)((u32)vt - XUL_VTABLE + XUL_APPEND_DATA);
  if (!vt || ((u32)vt - XUL_VTABLE) & 0xfff || f[0] != 0xe92d4ff0 || f[1] != 0xe24dd044) {
    say("tvabi: not the libxul this was made for, no append guard\n"); return;
  }
  void *page = (void *)((u32)f & ~0xfffu);
  if (mprotect(page, 0x1000, 7)) { say("tvabi: mprotect failed, no append guard\n"); return; }
  append_data_rest = (u32)(f + 2);
  f[1] = (u32)append_data_guard;
  f[0] = 0xe51ff004;                  /* ldr pc, [pc, #-4] */
  struct { u32 addr, len; } sync = { (u32)f, 8 };
  sysarch(0 /* ARM_SYNC_ICACHE */, &sync);
  mprotect(page, 0x1000, 5);
  say("tvabi: appends to a dead track buffer now fail instead of crashing\n");
}

/* ---------- debugging: TVABI_NO_CRASH_HANDLER=1 ----------
 * Gecko installs its own SIGSEGV/SIGBUS handlers, which re-raise the signal
 * from inside the handler, so the core dump shows the handler, not the fault.
 * With this set, those handlers are accepted but not installed.
 */
static int skip_handler(int sig, const void *act) {
  static int on = -1;
  if (on < 0) { const char *v = getenv("TVABI_NO_CRASH_HANDLER"); on = v && *v == '1'; }
  return on && act && (sig == 10 /* SIGBUS */ || sig == 11 /* SIGSEGV */);
}
#define SIGACTION(fn, sym) \
  int fn(int sig, const void *act, void *old) { \
    REAL(int (*)(int, const void *, void *), sym); \
    if (skip_handler(sig, act)) { \
      if (log_on()) { say("tvabi: not installing handler for signal "); dec(sig); say("\n"); } \
      return old ? real(sig, NULL, old) : 0; } \
    return real(sig, act, old); }
SIGACTION(sigaction, "sigaction")
SIGACTION(_sigaction, "_sigaction")
SIGACTION(__sys_sigaction, "__sys_sigaction")

/* ---------- unbuffered stdout ----------
 * With stdout going to a file, the TV's programs' printf output (Gecko's
 * "Mhs INFO" lines and the like) sits in a buffer and is lost when they crash.
 */
extern void *__stdoutp;
extern int setvbuf(void *, char *, int, size_t);
__attribute__((constructor)) static void unbuffer_stdout(void) {
  setvbuf(__stdoutp, NULL, 2 /* _IONBF */, 0);
}
