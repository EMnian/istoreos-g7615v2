// SPDX-License-Identifier: GPL-2.0-only
// Cross-compile with -DWAN_SPEED_TEST -Itests for test-wan-luci.sh only.
static const struct endpoint nodes[] = {
    { "loopback", "http://127.0.0.1:8889/cgi-bin" }
};
static const long limits[] = { 12 * MIB, 4 * MIB };
static const int windows[] = { 2800, 2400 };
#define STATE_DIR "/var/run/g7615-wanspeed"
#define MIN_INTERVAL 15000
