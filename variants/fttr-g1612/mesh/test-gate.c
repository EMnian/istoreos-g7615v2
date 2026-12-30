// SPDX-License-Identifier: GPL-2.0-only
// Exercise the production selection and safety branches without a device.
#include <assert.h>
#include <stdint.h>
#include <stdbool.h>
#include <stdio.h>
#include <string.h>
enum { PROTO_MODE_EASYMESH_STD = 3, WSC_MSG_M1 = 4, WSC_MSG_NACK = 14,
       I1905_MAX_RADIOS = 3, I1905_MAX_PEER_BSSIDS = 8,
       CMDU_AP_AUTOCONFIG_WSC = 9, CMDU_AP_AUTOCONFIG_RENEW = 10 };
struct slot { bool enabled; char key[1]; uint8_t band_mask; uint16_t wsc_auth; };
/* REPORT */
struct i1905_peer {
	struct fttr_sync_report fttr;
	bool used;
	uint8_t hops, src_mac[6], al_mac[6], bssid_count, radio_count, sta_count;
	struct i1905_peer_bss bss_detail[2];
	struct i1905_peer_radio radios[2];
	uint8_t sta_bssid[2][6], sta_macs[2][6], sta_11kv[2];
};
/* REVIEW */
static void check_review(void)
{
	struct i1905_peer p = { .used=true, .hops=1, .src_mac={2,1}, .al_mac={2,1},
		.bssid_count=1, .radio_count=1, .sta_count=1,
		.bss_detail={{.bssid={2,2}, .ruid={2,3}, .ssid="Home"}},
		.radios={{.ruid={2,3}, .band_verified=true, .band=1, .channel=36, .fttr_channel_mono=10}},
		.sta_bssid={{2,2}}, .sta_macs={{2,4}}, .sta_11kv={2} };
	struct fttr_review x = { .local={2,5}, .bssid={2,2}, .ruid={2,3}, .channel=36,
		.ssid="Home", .auth="sae-mixed" };
	p.fttr.last_bss_mono = p.fttr.last_sta_mono = 10;
	assert(fttr_match(&p, &x, 1, 55));
	assert(!fttr_match(&p, &x, 0, 55) && !fttr_match(&p, &x, 1, 56));
	assert(!fttr_reviewed_path(&p, x.bssid, x.local, p.sta_macs[0], 10));
	p.fttr.review[1] = x;
	assert(fttr_reviewed_path(&p, x.bssid, x.local, p.sta_macs[0], 55));
	assert(!fttr_reviewed_path(&p, x.bssid, x.ruid, p.sta_macs[0], 10));
	assert(!fttr_reviewed_path(&p, x.bssid, x.local, x.ruid, 10));
	p.sta_11kv[0] = 1;
	assert(!fttr_reviewed_path(&p, x.bssid, x.local, p.sta_macs[0], 10));
	p.sta_11kv[0] = 2;
	p.fttr.last_sta_mono = 9;
	assert(!fttr_reviewed_path(&p, x.bssid, x.local, p.sta_macs[0], 55));
	p.radios[0].fttr_channel_mono = 9;
	assert(!fttr_match(&p, &x, 1, 55));
	p.radios[0].fttr_channel_mono = 10;
	p.hops = 2;
	assert(!fttr_match(&p, &x, 1, 55));
	p.hops = 1;
	p.fttr.requested = 1;
	assert(!fttr_match(&p, &x, 1, 55));
	p.fttr.requested = 0;
	p.fttr.nack = true;
	assert(!fttr_match(&p, &x, 1, 55));
	p.fttr.nack = false;
	p.bss_detail[0].ssid[0] = 'X';
	assert(!fttr_match(&p, &x, 1, 55));
	puts("PASS: manual review only, direct AP binding, fresh channel, station and BSS, no NACK override");
}
struct model_peer { struct fttr_sync_report fttr; };
struct i1905_ctx {
	int64_t pair_until_mono;
	bool is_controller, wps_gate_1905;
	int proto_mode, bss_count;
	uint8_t fttr_target[6], fttr_count, wsc_sess[16];
	struct slot fttr_profile[2], bss[2];
};
static struct i1905_ctx g_i1905;
static int64_t g_pair_until_mono;
static int called;
static const uint8_t target[6] = { 2,0,0,0,0,1 };
static const uint8_t other[6] = { 2,0,0,0,0,2 };
static void zm_memzero_explicit(void *p, size_t size) { memset(p, 0, size); }
/* CLOSE */
/* PICK */
/* TX */
static void select_node(struct i1905_ctx *ctx, const uint8_t *peer_al,
			int64_t now_mono, struct model_peer *peer, uint8_t rf)
{
	struct { uint8_t rf_bands; } m1 = { rf };
	/* SELECT */
	called = ctx->bss[0].key[0];
}
static void dispatch(struct i1905_ctx *ctx, const uint8_t *src_mac, const uint8_t *al,
		     int64_t now_mono, struct model_peer *peer, uint8_t rf)
{
	uint8_t mtype = WSC_MSG_M1;
	/* OPEN */
	select_node(ctx, al, now_mono, peer, rf);
	ctx->bss_count = 0;
	memset(ctx->bss, 0, sizeof(ctx->bss));
}
int main(void)
{
	struct i1905_ctx *s = &g_i1905;
	check_review();
	struct model_peer peer = {0};
	s->proto_mode = PROTO_MODE_EASYMESH_STD;
	s->is_controller = s->wps_gate_1905 = true;
	s->pair_until_mono = 60;
	s->fttr_count = 2;
	s->fttr_profile[0] = (struct slot){true, {1}, 1, 0x0020};
	s->fttr_profile[1] = (struct slot){true, {2}, 2, 0x0040};
	memcpy(s->fttr_target, target, 6);
	dispatch(s, other, target, 1, &peer, 1);
	dispatch(s, target, other, 1, &peer, 1);
	dispatch(s, target, target, 60, &peer, 1);
	dispatch(s, target, target, 59, NULL, 1);
	s->wps_gate_1905 = false;
	dispatch(s, target, target, 59, &peer, 1);
	assert(!called);
	s->wps_gate_1905 = true;
	dispatch(s, target, target, 59, &peer, 3);
	dispatch(s, target, target, 59, &peer, 0);
	dispatch(s, target, target, 59, &peer, 4);
	assert(!called && peer.fttr.ambiguous);
	dispatch(s, target, target, 59, &peer, 1);
	assert(called == 1);
	dispatch(s, target, target, 59, &peer, 2);
	assert(called == 2);
	s->fttr_count = 1;
	called = 0;
	dispatch(s, target, target, 59, &peer, 2);
	assert(!called);
	s->fttr_profile[0].band_mask = 3;
	dispatch(s, target, target, 59, &peer, 3);
	assert(called == 1);
	assert(!fttr_allow_auth(&peer.fttr, 2, 0x40, 0x20, false, false));
	assert(peer.fttr.no_sae == 2);
	assert(fttr_allow_auth(&peer.fttr, 2, 0x40, 0x60, false, false));
	assert(!fttr_allow_auth(&peer.fttr, 2, 0x40, 0x60, true, false));
	assert(!fttr_allow_auth(&peer.fttr, 2, 0x20, 0x20, true, true));
	assert(fttr_allow_auth(&peer.fttr, 2, 0x20, 0x20, true, false));
	peer.fttr.observed = 3;
	fttr_note_tx(&peer.fttr, 2);
	assert(peer.fttr.sent == 2 && peer.fttr.observed == 1 && !peer.fttr.no_sae);
	assert(fttr_tx_allowed(s, CMDU_AP_AUTOCONFIG_WSC, target, 59));
	assert(!fttr_tx_allowed(s, CMDU_AP_AUTOCONFIG_WSC, target, 60));
	assert(!fttr_tx_allowed(s, CMDU_AP_AUTOCONFIG_WSC, other, 50));
	assert(!fttr_tx_allowed(s, CMDU_AP_AUTOCONFIG_RENEW, target, 61));
	assert(!fttr_tx_allowed(s, CMDU_AP_AUTOCONFIG_WSC, target, 0));
	uint8_t report[] = {1, 2,0,0,0,0,1, 1, 2,0,0,0,0,2, 1, 'X'};
	assert(fttr_complete_bss(report, sizeof(report)));
	assert(!fttr_complete_bss(report, sizeof(report)-1));
	report[0] = 2;
	assert(!fttr_complete_bss(report, sizeof(report)));
	close_profile();
	assert(!fttr_tx_allowed(s, CMDU_AP_AUTOCONFIG_WSC, target, 10));
	assert(!fttr_tx_allowed(s, CMDU_AP_AUTOCONFIG_RENEW, target, 10));
	called = 0;
	dispatch(s, target, target, 1, &peer, 1);
	assert(!called && !s->fttr_count && !s->fttr_profile[0].key[0] && !s->fttr_profile[1].key[0]);
	puts("PASS: explicit target, expiry, cancel, RF masks, split profiles, ambiguous requests, no pure SAE downgrade");
}
