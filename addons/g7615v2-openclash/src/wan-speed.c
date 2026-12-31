// SPDX-License-Identifier: GPL-2.0-only
// One bounded, on-demand WAN measurement. The browser only receives snapshots.
#define _GNU_SOURCE
#include <arpa/inet.h>
#include <curl/curl.h>
#include <errno.h>
#include <fcntl.h>
#include <net/if.h>
#include <signal.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <sys/file.h>
#include <sys/stat.h>
#ifdef __linux__
#include <sys/syscall.h>
#endif
#include <time.h>
#include <unistd.h>

#define MIB (1024U * 1024U)
#define STREAMS 4
#define COUNT(a) (sizeof(a) / sizeof((a)[0]))
enum direction { DOWN, UP };
struct endpoint { const char *name, *origin; };

/* Only fixed public speed-test endpoints. No remote configuration, redirects,
 * browser data, or inspection of traffic from other devices. */
#ifndef WAN_SPEED_TEST
static const struct endpoint nodes[] = {
    { "南京电信", "http://5gnanjing.speedtest.jsinfo.net:8080" },
    { "上海联通", "http://mobile.shunicomtest.com:8080" },
    { "苏州电信", "http://4gsuzhou1.speedtest.jsinfo.net:8080" }
};
static const long limits[] = { 768 * MIB, 256 * MIB };
static const int windows[] = { 6000, 5000 };
#define STATE_DIR "/var/run/g7615-wanspeed"
#define MIN_INTERVAL 15000
#else
#include "wan-speed-fixture.h"
#endif

static int64_t now_ms(void)
{
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (int64_t)ts.tv_sec * 1000 + ts.tv_nsec / 1000000;
}

static struct {
    long long id;
    const struct endpoint *node;
    char device[IF_NAMESIZE + 4];
    double ping, mbps[2];
    unsigned progress;
    bool blocked, saw_fake, system_route;
} job;

static bool snapshot(const char *phase, const char *reason)
{
    FILE *f = fopen("state.new", "w");
    if (!f) return false;
    int n = fprintf(f, "{\"id\":\"%lld\",\"phase\":\"%s\",\"node\":\"%s\","
        "\"ping\":%.2f,\"down\":%.2f,\"up\":%.2f,\"progress\":%u,\"error\":\"%s\",\"system_route\":%s}\n",
        job.id, phase, job.node ? job.node->name : "", job.ping,
        job.mbps[DOWN], job.mbps[UP], job.progress, reason,
        job.system_route ? "true" : "false");
    return fclose(f) == 0 && n > 0 && rename("state.new", "state") == 0;
}

static bool stopped(void)
{
    FILE *f = fopen("stop", "r");
    if (!f) return false;
    long long id = 0;
    bool matches = fscanf(f, "%lld", &id) == 1 && id == job.id;
    fclose(f);
    return matches;
}

/* Check the address passed to socket(), including on every reconnect. */
static bool public_v4(uint32_t ip)
{
    uint32_t hi = ip >> 24;
    return hi != 0 && hi != 10 && hi != 127 && hi < 224 &&
        (ip >> 22) != 0x191 && (ip >> 16) != 0xa9fe && (ip >> 20) != 0xac1 &&
        (ip >> 16) != 0xc0a8 && (ip >> 17) != 0x6309 &&
        (ip >> 8) != 0xc00000 && (ip >> 8) != 0xc00002 &&
        (ip >> 8) != 0xc63364 && (ip >> 8) != 0xcb0071;
}

static curl_socket_t open_socket(void *arg, curlsocktype purpose, struct curl_sockaddr *addr)
{
    (void)arg;
    if (purpose != CURLSOCKTYPE_IPCXN || addr->family != AF_INET) return CURL_SOCKET_BAD;
    uint32_t ip = ntohl(((struct sockaddr_in *)&addr->addr)->sin_addr.s_addr);
    /* A synthetic address is only meaningful to the existing system route.
     * Never force it onto the physical WAN or mix routes within a result. */
    if ((ip >> 16) == 0xc612) {  /* Mihomo default 198.18.0.0/16 */
        job.saw_fake = true;
        if (!job.system_route) return CURL_SOCKET_BAD;
    } else if (job.system_route || (!public_v4(ip)
#ifdef WAN_SPEED_TEST
        && ip != INADDR_LOOPBACK
#endif
    )) {
        job.blocked = true;
        return CURL_SOCKET_BAD;
    }
    return socket(addr->family, addr->socktype, addr->protocol);
}

struct stream {
    CURL *easy;
    char reply[128];
    size_t size, received;
    bool download, active;
    int64_t start;
};

static size_t receive(void *ptr, size_t size, size_t nmemb, void *opaque)
{
    struct stream *s = opaque;
    size_t n = size * nmemb;
    if (s->download) {
        if (n > s->size - s->received) return 0;
    } else {
        if (n >= sizeof(s->reply) - s->received) return 0;
        memcpy(s->reply + s->received, ptr, n);
        s->reply[s->received + n] = 0;
    }
    s->received += n;
    return n;
}

static bool setup(struct stream *s)
{
    CURL *c = s->easy = curl_easy_init();
    if (!c) return false;
    return (job.system_route || curl_easy_setopt(c, CURLOPT_INTERFACE, job.device) == CURLE_OK) &&
        curl_easy_setopt(c, CURLOPT_USERAGENT, "RouterWANTest/1.0") == CURLE_OK &&
        curl_easy_setopt(c, CURLOPT_IPRESOLVE, CURL_IPRESOLVE_V4) == CURLE_OK &&
        curl_easy_setopt(c, CURLOPT_OPENSOCKETFUNCTION, open_socket) == CURLE_OK &&
        curl_easy_setopt(c, CURLOPT_NOPROXY, "*") == CURLE_OK &&
        curl_easy_setopt(c, CURLOPT_CONNECTTIMEOUT_MS, 1800L) == CURLE_OK &&
        curl_easy_setopt(c, CURLOPT_TIMEOUT_MS, 2200L) == CURLE_OK &&
        curl_easy_setopt(c, CURLOPT_PRIVATE, s) == CURLE_OK &&
        curl_easy_setopt(c, CURLOPT_WRITEFUNCTION, receive) == CURLE_OK &&
        curl_easy_setopt(c, CURLOPT_WRITEDATA, s) == CURLE_OK &&
        curl_easy_setopt(c, CURLOPT_BUFFERSIZE, 128L * 1024) == CURLE_OK &&
        curl_easy_setopt(c, CURLOPT_NOSIGNAL, 1L) == CURLE_OK;
}

static bool valid_response(struct stream *s, const char *mime)
{
    long code = 0;
    char *type = NULL;
    curl_easy_getinfo(s->easy, CURLINFO_RESPONSE_CODE, &code);
    curl_easy_getinfo(s->easy, CURLINFO_CONTENT_TYPE, &type);
    size_t n = strlen(mime);
    return code == 200 && type && !strncasecmp(type, mime, n) &&
        (type[n] == ';' || !type[n]);
}

/* Discard DNS/TCP setup. Use the median of three warm HTTP round-trips. */
static bool measure_ping(const struct endpoint *node)
{
    char url[180];
    snprintf(url, sizeof(url), "%s/hello", node->origin);
    struct stream s = {0};
    double sample[3];
    bool ok = setup(&s) && curl_easy_setopt(s.easy, CURLOPT_URL, url) == CURLE_OK;
    for (int i = -1; ok && i < 3; i++) {
        s.received = 0;
        ok = !stopped() && curl_easy_perform(s.easy) == CURLE_OK &&
            valid_response(&s, "text/plain") && s.received >= 6 &&
            memcmp(s.reply, "hello ", 6) == 0;
        if (ok && i >= 0) {
            double t = 0;
            curl_easy_getinfo(s.easy, CURLINFO_STARTTRANSFER_TIME, &t);
            sample[i] = t * 1000;
        }
    }
    if (s.easy) curl_easy_cleanup(s.easy);
    if (!ok) return false;
    for (int i = 0; i < 2; i++)
        for (int j = i + 1; j < 3; j++)
            if (sample[j] < sample[i]) {
                double t = sample[i]; sample[i] = sample[j]; sample[j] = t;
            }
    job.node = node;
    job.ping = sample[1];
    return true;
}

/* All four streams share a small, locally generated block. libcurl reads
 * POSTFIELDS without copying it. Incoming payloads are never saved. */
static unsigned char payload[2 * MIB];
static unsigned request_number;

static bool queue(CURLM *multi, struct stream *s, struct curl_slist *headers,
                  enum direction dir, size_t size, long timeout)
{
    CURL *c = s->easy;
    char url[200];
    s->received = 0;
    s->reply[0] = 0;
    s->size = size;
    s->download = dir == DOWN;
    if (s->download) {
        snprintf(url, sizeof(url), "%s/download?size=%zu&r=%u",
            job.node->origin, size, ++request_number);
    } else {
        snprintf(url, sizeof(url), "%s/upload", job.node->origin);
        if (curl_easy_setopt(c, CURLOPT_POSTFIELDSIZE, (long)size) != CURLE_OK ||
            curl_easy_setopt(c, CURLOPT_POSTFIELDS, payload) != CURLE_OK)
            return false;
    }
    s->start = now_ms();
    s->active = curl_easy_setopt(c, CURLOPT_TIMEOUT_MS, timeout) == CURLE_OK &&
        curl_easy_setopt(c, CURLOPT_URL, url) == CURLE_OK &&
        curl_easy_setopt(c, CURLOPT_HTTPHEADER, headers) == CURLE_OK &&
        curl_multi_add_handle(multi, c) == CURLM_OK;
    return s->active;
}

static bool verified(struct stream *s)
{
    if (s->download)
        return valid_response(s, "application/octet-stream") && s->received == s->size;
    char ack[48];
    int len = snprintf(ack, sizeof(ack), "size=%zu", s->size);
    return valid_response(s, "text/plain") &&
        s->received >= (size_t)len && !memcmp(s->reply, ack, len) &&
        strspn(s->reply + len, "\r\n") == s->received - (size_t)len;
}

/* Count only complete, validated requests, across one common wall clock.
 * Adapt block sizes so a slow uplink can still complete several transfers. */
static bool measure(enum direction dir)
{
    const char *phase = dir == DOWN ? "download" : "upload";
    const size_t first = dir == DOWN ? MIB / 4 : MIB / 32;
    const size_t maximum = dir == DOWN ? 8 * MIB : sizeof(payload);
    struct stream streams[STREAMS] = {0};
    CURLM *multi = curl_multi_init();
    struct curl_slist *headers = NULL;
    bool success = false;
    long requested = 0, confirmed = 0;
    int active = 0, valid = 0;
    int64_t start = now_ms(), end = start + windows[dir], update = 0, last = start;
    if (!multi) return false;
    headers = curl_slist_append(NULL, "Cache-Control: no-store, no-cache");
    if (!headers) goto out;
    if (dir == UP) {
        struct curl_slist *h = curl_slist_append(headers, "Content-Type: application/octet-stream");
        if (!h) goto out;
        headers = h;
        h = curl_slist_append(headers, "Expect:");
        if (!h) goto out;
        headers = h;
    }
    for (unsigned i = 0; i < STREAMS && requested + (long)first <= limits[dir]; i++) {
        if (!setup(&streams[i]) || !queue(multi, &streams[i], headers, dir, first, windows[dir]))
            goto out;
        requested += first;
        active++;
    }
    while (active && now_ms() < end) {
        int running, left;
        if (curl_multi_perform(multi, &running) != CURLM_OK) goto out;
        int64_t now = now_ms();
        if (now >= update) {
            if (stopped()) goto out;
            unsigned elapsed = (unsigned)(now - start);
            if (elapsed > (unsigned)windows[dir]) elapsed = windows[dir];
            job.progress = (dir == DOWN ? 5 : 55) + (dir == DOWN ? 50 : 44) * elapsed / windows[dir];
            if (confirmed && elapsed) job.mbps[dir] = confirmed * 0.008 / elapsed;
            if (!snapshot(phase, "")) goto out;
            update = now + 250;
        }
        CURLMsg *msg;
        while ((msg = curl_multi_info_read(multi, &left))) {
            if (msg->msg != CURLMSG_DONE) continue;
            struct stream *s = NULL;
            curl_easy_getinfo(msg->easy_handle, CURLINFO_PRIVATE, &s);
            bool good = msg->data.result == CURLE_OK && s && verified(s);
            curl_multi_remove_handle(multi, msg->easy_handle);
            if (!s) goto out;
            s->active = false;
            active--;
            if (!good) continue;
            valid++;
            confirmed += s->size;
            last = now_ms();
            if (end - last < 60 || requested >= limits[dir]) continue;
            long took = (long)(last - s->start);
            size_t size = s->size * 250 / (took > 0 ? took : 1);
            if (size < 8192) size = 8192;
            if (size > maximum) size = maximum;
            if (size > (size_t)(limits[dir] - requested)) size = limits[dir] - requested;
            if (queue(multi, s, headers, dir, size, (long)(end - last))) {
                requested += size;
                active++;
            }
        }
        if (active && !running) continue;
        if (active && curl_multi_poll(multi, NULL, 0, 80, NULL) != CURLM_OK) goto out;
    }
    /* A single quick block followed by a stalled connection is not a result. */
    if (valid >= 2 && last > start &&
        (last - start >= windows[dir] * 2 / 3 || confirmed == limits[dir])) {
        job.mbps[dir] = confirmed * 0.008 / (last - start);
        success = true;
    }
out:
    for (unsigned i = 0; i < STREAMS; i++) {
        if (streams[i].active) curl_multi_remove_handle(multi, streams[i].easy);
        if (streams[i].easy) curl_easy_cleanup(streams[i].easy);
    }
    curl_multi_cleanup(multi);
    curl_slist_free_all(headers);
    if (!success) job.mbps[dir] = 0;
    return success;
}

static void run_test(void)
{
    if (curl_global_init(CURL_GLOBAL_DEFAULT) != CURLE_OK) {
        snapshot("error", "worker");
        return;
    }
    request_number = (unsigned)job.id;
    bool via_system[COUNT(nodes)] = { false };
    for (unsigned i = 0; i < COUNT(nodes) && !stopped(); i++) {
        job.saw_fake = false;
        if (measure_ping(&nodes[i])) break;
        via_system[i] = job.saw_fake;
    }
    for (unsigned i = 0; !job.node && i < COUNT(nodes) && !stopped(); i++) {
        if (!via_system[i]) continue;
        job.system_route = true;
        if (measure_ping(&nodes[i])) break;
    }
    if (!job.node) {
        if (stopped()) snapshot("cancelled", "");
        else snapshot("error", job.blocked ? "dns" : "node");
    } else {
        bool down = measure(DOWN);
        bool up = false;
        if (!stopped()) {
            FILE *rand = fopen("/dev/urandom", "rb");
            if (rand) {
                bool ok = fread(payload, 1, sizeof(payload), rand) == sizeof(payload);
                fclose(rand);
                if (ok) up = measure(UP);
            }
        }
        if (stopped()) snapshot("cancelled", "");
        else {
            job.progress = 100;
            if (down && up) snapshot("done", "");
            else if (down || up) snapshot("partial", down ? "up" : "down");
            else snapshot("error", "transfer");
        }
    }
    curl_global_cleanup();
}

static int detach(int lock)
{
    int fd = open("/dev/null", O_RDWR);
    if (fd < 0 || setsid() < 0) return -1;
    for (int i = 0; i <= 2; i++)
        if (dup2(fd, i) < 0) return -1;
    /* Do not inherit the request's pipe, ubus connection or HTTP socket. */
    if (lock != 3 && dup2(lock, 3) < 0) return -1;
#ifdef SYS_close_range
    if (syscall(SYS_close_range, 4, ~0U, 0) == 0) return 0;
#endif
    long maxfd = sysconf(_SC_OPEN_MAX);
    for (int i = 4; i < maxfd; i++) close(i);
    return 0;
}

int main(int argc, char **argv)
{
    if (argc != 2 || !argv[1][0] || strlen(argv[1]) >= IF_NAMESIZE ||
        strspn(argv[1], "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_.-") != strlen(argv[1]))
        return 2;
    umask(077);
    if (mkdir(STATE_DIR, 0700) && errno != EEXIST) return 1;
    int dir = open(STATE_DIR, O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
    struct stat info;
    if (dir < 0 || fstat(dir, &info) || info.st_uid != geteuid() ||
        (info.st_mode & 077) || fchdir(dir)) return 1;
    close(dir);
    int lock = open("lock", O_CREAT | O_RDWR | O_NOFOLLOW, 0600);
    if (lock < 0) return 1;
    if (flock(lock, LOCK_EX | LOCK_NB)) {
        if (errno != EWOULDBLOCK) return 1;
        puts("busy");
        return 0;
    }
    job.id = now_ms();
    char prev[32] = {0};
    ssize_t n = read(lock, prev, sizeof(prev) - 1);
    if (n < 0) return 1;
    long long age = job.id - atoll(prev);
    if (n && age >= 0 && age < MIN_INTERVAL && access("state", F_OK) == 0) {
        puts("cooldown");
        return 0;
    }
    snprintf(job.device, sizeof(job.device), "if!%s", argv[1]);
    if (ftruncate(lock, 0) || lseek(lock, 0, SEEK_SET) < 0 ||
        dprintf(lock, "%lld\n", job.id) < 0 || !snapshot("connecting", "")) return 1;
    pid_t pid = fork();
    if (pid < 0) { snapshot("error", "worker"); return 1; }
    if (pid > 0) {
        puts("started");
        return 0;
    }
    if (detach(lock)) { snapshot("error", "worker"); _exit(1); }
    signal(SIGPIPE, SIG_IGN);
    alarm(30);
    run_test();
    _exit(0);
}
