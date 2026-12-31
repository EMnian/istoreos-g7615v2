// SPDX-License-Identifier: GPL-2.0-only
#define main upstream_tests
#include "tests/test_rereg.c"
#undef main

static int write_count, write_result;

static int save_removal(const char *sn)
{
	assert(!strcmp(sn, "TEST00000001"));
	write_count++;
	return write_result;
}

int main(void)
{
	struct fttr_onu old = {
		.present = true, .state = ONU_STATE_OFFLINE,
		.whitelisted = true, .sn = "TEST00000001",
	};
	struct fttr_onu connected = {
		.present = true, .online = true, .onu_id = 1,
		.state = ONU_STATE_OMCI_SYNCED, .sn = "TEST00000002",
	};
	uint8_t raw[8] = { 'T', 'E', 'S', 'T', 0, 0, 0, 1 };

	ctx.onus[0] = old;
	ctx.onus[1] = connected;
	assert(zx201_olt_forget_onu(&ctx, connected.sn, save_removal) == -EBUSY);
	assert(zx201_olt_forget_onu(&ctx, "TEST00000003", save_removal) == -ENOENT);
	assert(zx201_olt_forget_onu(&ctx, "", save_removal) == -EINVAL);
	ctx.onus[0].state = ONU_STATE_O4_RANGING;
	assert(zx201_olt_forget_onu(&ctx, old.sn, save_removal) == -EBUSY);
	ctx.onus[0] = old;
	ctx.onus[0].blocked = true;
	assert(zx201_olt_forget_onu(&ctx, old.sn, save_removal) == -EBUSY);
	ctx.onus[0] = old;
	ctx.onus[0].dba_wd_hold = true;
	assert(zx201_olt_forget_onu(&ctx, old.sn, save_removal) == -EBUSY);
	ctx.onus[0] = old;
	strcpy(ctx.cfg.omci_g1612_sn, old.sn);
	assert(zx201_olt_forget_onu(&ctx, old.sn, save_removal) == -EBUSY);
	ctx.cfg.omci_g1612_sn[0] = '\0';
	ctx.onus[2] = old;
	assert(zx201_olt_forget_onu(&ctx, old.sn, save_removal) == -EBUSY);
	memset(&ctx.onus[2], 0, sizeof(ctx.onus[2]));
	assert(write_count == 0);

	write_result = -EIO;
	assert(zx201_olt_forget_onu(&ctx, old.sn, save_removal) == -EIO);
	assert(ctx.onus[0].present && ctx.onus[0].whitelisted);
	write_result = 0;
	assert(zx201_olt_forget_onu(&ctx, "test00000001", save_removal) == 0);
	assert(!ctx.onus[0].present && !ctx.onus[0].whitelisted && write_count == 2);
	assert(ctx.onus[1].online && ctx.onus[1].state == ONU_STATE_OMCI_SYNCED);
	assert(zx201_onu_config_slot(&ctx, connected.sn) == &ctx.onus[1]);
	assert(zx201_onu_config_slot(&ctx, old.sn) == &ctx.onus[0]);
	assert(alloc_or_find_onu(&ctx, old.sn, raw) == &ctx.onus[0]);
	assert(ctx.onus[0].present && !ctx.onus[0].whitelisted);

	puts("PASS: remove one offline ONU, preserve active ONU, reuse slot, and rediscover");
	return 0;
}
