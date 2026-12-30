// SPDX-License-Identifier: GPL-2.0-only
// Reuse the upstream chip model, including the actual O5 retry scheduler.
#define main upstream_tests
#include "tests/test_rereg.c"
#undef main

#ifdef FTTR_OMCI_DIAG_V2
static void grant_words(uint32_t values[8])
{
	unsigned int n = 0;
	wlog_n = 0;
	zx201_dba_static_map(&ctx);
	for (unsigned int i = 0; i < wlog_n; ++i) {
		if (wlog[i].reg == ZX201_REG_DBA_BWMDAT0 || wlog[i].reg == ZX201_REG_DBA_BWMDAT1) {
			assert(n < 8);
			values[n++] = wlog[i].val;
		}
	}
	assert(n == 8);
}
#endif

int main(void)
{
	assert(!upstream_tests());
	start(FTTR_LOID_LEGACY, 0);
	ctx.native_auto = FTTR_NATIVE_G7615V2;
	strcpy(ctx.cfg.omci_g1612_sn, "TEST00000002");
	/* ONU 1 has an empty MIB. ONU 0 is already carrying service. */
#ifdef FTTR_OMCI_DIAG_V2
	sl[1].empty_upload = true;
#endif
	run(200, false);
	struct fttr_onu *a = &ctx.onus[0], *b = &ctx.onus[1];
	assert(a->state == ONU_STATE_OMCI_SYNCED && !a->diag.guard);
	assert(b->diag.guard && b->diag.mib_retried && b->diag.mib_stopped);
	assert(b->state == ONU_STATE_O5_OPERATION && !b->prov_phase);
	assert(b->prov_tries == 1 && b->omci_timeouts == 0);
	assert(sl[0].resets == 1 && sl[1].resets == 1);
	assert(sl[0].regs == 1 && sl[1].regs == 1 && !laser_restarts);
#ifdef FTTR_OMCI_DIAG_V2
	assert(!b->diag.recover_at_ms && b->diag.recovery_count == 2);
	assert(b->diag.issue && !strcmp(b->diag.issue, "mib"));
	/* Test partial-service protection and the session-only link history. */
	uint32_t before[8], after[8];
	assert(!ctx.dba_hw);
	grant_words(before);
	a->state = ONU_STATE_OMCI_DEGRADED;
	assert(fttr_onu_service_open(&ctx, a));
	grant_words(after);
	assert(!memcmp(before, after, sizeof(before)));
	for (int i = 0; i < 120; ++i) {
		sl[0].sync = (uint8_t)(i % 2);
		sl[0].gem_res = 5;
		run(10, false);
	}
	assert(sl[0].resets == 1 && sl[1].resets == 1 && !laser_restarts);
	assert(a->state == ONU_STATE_OMCI_DEGRADED && !a->prov_phase);
	puts("PASS: identical static DBA grants and 1200 simulated seconds of sync jitter without reset");
	assert(zx201_other_onu_in_service(&ctx, b));
	assert(!zx201_relock(&ctx, b, fttr_mono_sec(), false));
	a->los_scans = FTTR_LOS_SCANS;
	a->gasp_mono = a->last_seen_mono;
	zx201_onu_silent(&ctx, a);
	assert(a->last_offline_mono == fttr_mono_sec());
	assert(a->last_offline_why == FTTR_OFFLINE_POWER);
	zx201_onu_burst_reset(&ctx, a);
	assert(a->last_offline_why == FTTR_OFFLINE_POWER && !a->offline_why);
#ifdef FTTR_HISTORY_SEC
	uint32_t lost, timeouts;
	fttr_count_events(a->events, fttr_mono_sec(), &lost, &timeouts);
	assert(lost == 1 && !timeouts);
	fttr_count_events(a->events, fttr_mono_sec() + 60, &lost, &timeouts);
	assert(!lost && !timeouts);
	struct fttr_bip_history h = {0};
	uint64_t delta;
	assert(!fttr_bip_recent(&h, 7, &delta));
	fttr_bip_note(&h, 7, 100U, true);
	assert(!fttr_bip_recent(&h, 7, &delta));
	for (int i = 8; i <= 80; ++i) {
		fttr_bip_note(&h, i, 2U, false);
		fttr_bip_note(&h, i, 1U, false);
	}
	for (int i = 0; i < 4; ++i)
		assert(fttr_bip_recent(&h, 80, &delta) == 60 && delta == 180U);
	assert(!fttr_bip_recent(&h, 87, &delta));
	fttr_bip_note(&h, 87, 9999U, false);
	assert(!fttr_bip_recent(&h, 87, &delta));
	fttr_bip_note(&h, 89, 0U, false);
	assert(fttr_bip_recent(&h, 89, &delta) == 2 && !delta);
	fttr_bip_note(&h, 90, 9999U, true);
	assert(!fttr_bip_recent(&h, 90, &delta));
	/* Simulate the watcher, including the no-burst interval before O5 drops. */
	bool changed = false;
	ctx.native_set = FTTR_NATIVE_G7615V2;
	ctx.bip_watch_valid = false;
	ctx.relight_pending = false;
	b->online = b->present = true;
	b->blocked = false;
	zx201_watch_upstream(&ctx, 100, &changed);
	regs[ZX201_REG_DTX_SUPERCNT] += 100;
	sop += 100;
	zx201_watch_upstream(&ctx, 102, &changed);
	assert(fttr_bip_recent(&ctx.bip_history, 102, &delta) == 2 && !delta);
	regs[ZX201_REG_DTX_SUPERCNT] += 100;
	zx201_watch_upstream(&ctx, 104, &changed);
	assert(!fttr_bip_recent(&ctx.bip_history, 104, &delta));
	assert(!changed);
	puts("PASS: silent burst gap clears the display window before ONU leaves O5");
	puts("PASS: 60-second event expiry, non-consuming BIP snapshots, stale data and new baselines");
#endif
	puts("PASS: degraded service blocks global relock and last signal loss survives registration");
#endif
	puts("PASS: 200 simulated seconds, two ONUs, no extra reset or relock");
	return 0;
}
