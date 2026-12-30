// SPDX-License-Identifier: GPL-2.0-only
// Reuse the upstream chip model, including the actual O5 retry scheduler.
#define main upstream_tests
#include "tests/test_rereg.c"
#undef main

int main(void)
{
	assert(!upstream_tests());
	start(FTTR_LOID_LEGACY, 0);
	ctx.native_auto = FTTR_NATIVE_G7615V2;
	strcpy(ctx.cfg.omci_g1612_sn, "TEST00000002");
	/* This model answers MIB Upload with zero entries. The first ONU
	 * remains in the stock r36 mode, the other uses the lab profile. */
	run(200, false);
	struct fttr_onu *a = &ctx.onus[0], *b = &ctx.onus[1];
	assert(a->state == ONU_STATE_OMCI_SYNCED && !a->diag.guard);
	assert(b->diag.guard && b->diag.mib_retried && b->diag.mib_stopped);
	assert(b->state == ONU_STATE_O5_OPERATION && !b->prov_phase);
	assert(b->prov_tries == 1 && b->omci_timeouts == 0);
	assert(sl[0].resets == 1 && sl[1].resets == 1);
	assert(sl[0].regs == 1 && sl[1].regs == 1 && !laser_restarts);
	puts("PASS: 200 simulated seconds, two ONUs, no extra reset or relock");
	return 0;
}
