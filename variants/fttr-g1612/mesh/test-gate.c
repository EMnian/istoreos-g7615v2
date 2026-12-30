// SPDX-License-Identifier: GPL-2.0-only
// Run only the application-level target and timeout checks. No frames or keys.
#include <assert.h>
#include <stdint.h>
#include <stdbool.h>
#include <stdio.h>
#include <string.h>
enum { PROTO_MODE_EASYMESH_STD = 3 };
struct slot { bool enabled; char key[1]; };
struct model {
	int64_t pair_until_mono;
	bool is_controller, wps_gate_1905;
	int proto_mode, bss_count;
	uint8_t fttr_target[6];
	struct slot fttr_profile, bss[1];
};
static struct model g_i1905;
static int64_t g_pair_until_mono;
static int called;
static const uint8_t target[6] = { 2,0,0,0,0,1 };
static const uint8_t other[6] = { 2,0,0,0,0,2 };
/* CLOSE */
static void select_node(struct model *ctx, const uint8_t *peer_al, int64_t now_mono, bool peer)
{
	/* SELECT */
	called++;
}
static void dispatch(struct model *ctx, const uint8_t *src_mac, const uint8_t *al,
		     int64_t now_mono, bool peer)
{
	/* OPEN */
	select_node(ctx, al, now_mono, peer);
	ctx->bss_count = 0;
	memset(ctx->bss, 0, sizeof(ctx->bss));
}
int main(void)
{
	struct model *s = &g_i1905;
	s->proto_mode = PROTO_MODE_EASYMESH_STD;
	s->is_controller = s->wps_gate_1905 = true;
	s->pair_until_mono = 60;
	s->fttr_profile.enabled = true;
	s->fttr_profile.key[0] = 1;
	memcpy(s->fttr_target, target, 6);
	dispatch(s, other, target, 1, true);
	dispatch(s, target, other, 1, true);
	dispatch(s, target, target, 60, true);
	dispatch(s, target, target, 59, false);
	s->wps_gate_1905 = false;
	dispatch(s, target, target, 59, true);
	assert(!called);
	s->wps_gate_1905 = true;
	dispatch(s, target, target, 59, true);
	assert(called == 1);
	close_profile();
	dispatch(s, target, target, 1, true);
	assert(called == 1 && !s->fttr_profile.enabled && !s->fttr_profile.key[0]);
	puts("PASS: selected address, timeout boundary and cancellation");
}
