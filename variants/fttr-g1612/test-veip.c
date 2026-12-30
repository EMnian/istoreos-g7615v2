// SPDX-License-Identifier: GPL-2.0-only
#define TEST_VEIP
#define main run_base
#include "test-omci.c"
#undef main

static void start_profile(void)
{
	begin(target, true, false);
	upload(403, 403, 1, true);
	configure(0, 0, 0);
	assert(nports == 5);
}

static void verify_ports(void)
{
	for (unsigned i = 0; i < nports; i++) {
		uint8_t c[32] = {0,0xf0,0};
		assert(tx.me_inst_be == created[i].me_inst_be && ntohs(tx.me_class_be) == 47);
		memcpy(c + 3, created[i].content, 6);
		deliver(tx, c);
	}
}

static void model(const char *name)
{
	uint8_t c[32] = {0,0x80,0};
	assert(ntohs(tx.me_class_be) == 257 && !tx.me_inst_be && get16(tx.content) == 0x8000);
	memcpy(c+3, name, strlen(name));
	deliver(tx, c);
}

static void done(unsigned state)
{
	assert(o->diag.veip_profile == state && o->diag.finished && !o->diag.checking);
#ifdef FTTR_OMCI_DIAG_V2
	bool ok = state == VEIP_APPLIED && o->diag.veip_readback && !strcmp(o->diag.veip_readback, "ok");
	assert(o->state == (ok ? ONU_STATE_OMCI_SYNCED : ONU_STATE_OMCI_DEGRADED));
	assert(o->diag.failed == !ok && !!o->diag.issue == !ok);
	assert(resets == 1 && !o->omci_timeouts);
#else
	assert(o->state == ONU_STATE_OMCI_SYNCED && resets == 1 && !o->omci_timeouts);
#endif
}

static void probe(void)
{
	start_profile();
	verify_ports();
	model("ZXHN G1612   ");
	assert(ntohs(tx.me_class_be) == FTTR_ZWRT_ME && tx.msg_type == OMCI_ACT_GET);
	ack(4);
	assert(ntohs(tx.me_class_be) == 171 && get16(tx.content) == 0x8200 &&
	       ntohs(tx.me_inst_be) == 0xf001 && tx.msg_type == OMCI_ACT_GET);
}

int main(void)
{
	static const uint8_t expect[5][32] = {
		{0, 0xa1, 1},
		{0x38,0,0x81,0,0x81,0,0},
		{4,0,0xf8,0,0,0,0xf8,0,0,0,0,15,0,0,0,15,0,0},
		{4,0,0xf8,0,0,0,0xe8,0,0,0,0,15,0,0,0,15,0,0},
		{4,0,0xe8,0,0,0,0xe8,0,0,0,0,15,0,0,0,15,0,0}
	};
#ifdef FTTR_OMCI_DIAG_V2
	for (unsigned int fault = 0; fault <= 10; ++fault) {
#else
	{
#endif
		probe();
		ack(5);
		for (int i = 0; i < 5; ++i) {
			assert(tx.msg_type == (i ? OMCI_ACT_SET : OMCI_ACT_CREATE));
			assert(ntohs(tx.me_class_be) == 171 && ntohs(tx.me_inst_be) == 0xf001);
			assert(!memcmp(tx.content,expect[i],32));
			struct zx201_omci_frame stale = tx;
			stale.tc_id_be ^= htons(2);
			unsigned count = sends;
			deliver(stale,NULL);
			assert(count == sends && o->diag.veip_profile == VEIP_PENDING);
			ack(0);
		}
#ifdef FTTR_OMCI_DIAG_V2
		uint8_t table[48] = {0};
		memcpy(table, expect[4] + 2, 16);
		memcpy(table + 16, expect[2] + 2, 16);
		memcpy(table + 32, expect[3] + 2, 16);
		if (fault == 1) table[41] ^= 1;
		if (fault == 2) memcpy(table, table + 16, 16);
		unsigned int before = sends;
		for (int n = 0; n < 5; ++n) {
			uint8_t c[32] = {0};
			assert(ntohs(tx.me_class_be) == 171 && ntohs(tx.me_inst_be) == 0xf001);
			assert(tx.msg_type == (n < 3 ? OMCI_ACT_GET : OMCI_ACT_GET_NEXT));
			assert(get16(tx.content) == (n == 0 ? 0x8200U : n == 1 ? 0x3800U : 0x0400U));
			memcpy(c + 1, tx.content, 2);
			if (n == 0) {
				put16(c + 4, fault == 3 ? 0x101U : 0xa101U);
				if (fault == 4) c[0] = 4;
				if (fault == 5) c[0] = 5;
			} else if (n == 1) {
				c[3] = c[5] = 0x81;
				if (fault == 6) c[7] = 1;
			} else if (n == 2) {
				c[6] = fault == 7 ? 32 : 48;
			} else {
				assert(get16(tx.content + 2) == n - 3);
				if (fault == 8) { tick(); break; }
				if (fault == 9) c[1] ^= 1;
				if (fault == 10 && n == 4) { tick(); break; }
				memcpy(c + 3, table + 29 * (n - 3), n == 3 ? 29 : 19);
			}
			struct zx201_omci_frame stale = tx;
			stale.tc_id_be ^= htons(2);
			unsigned int sent = sends;
			deliver(stale, c);
			stale = tx;
			stale.msg_type = 0xa0U | (tx.msg_type & 31U);
			memcpy(stale.content, c, sizeof(stale.content));
			omci_prov_reply(&ctx, o, &stale);
			assert(sends == sent && o->diag.veip_profile == VEIP_PENDING);
			deliver(tx, c);
			if (o->diag.finished) break;
		}
		assert(sends <= before + 4);
		assert(!strcmp(o->diag.veip_readback, !fault ? "ok" :
		               fault >= 8 || fault == 4 ? "unknown" : "mismatch"));
#endif
		done(VEIP_APPLIED);
	}
#ifdef FTTR_OMCI_DIAG_V2
	puts("PASS: ME171 Get and Get Next, both TPIDs, 48 bytes, reordered rows, gaps and duplicate rows");
	start_profile(); verify_ports(); model("  ZXHN G1612 "); tick(); done(VEIP_TIMEOUT);
	assert(!strcmp(o->diag.veip_stage, "marker"));
	start_profile();
	uint8_t other[32] = {1, 0x49, 1, 2};
	omci_prov_learn(o, other);
	assert(o->diag.veip_ambiguous);
	verify_ports(); done(VEIP_SKIPPED);
	assert(!strcmp(o->diag.veip_stage, "instance"));
	start_profile(); verify_ports(); model("G1612 V1"); done(VEIP_SKIPPED);
	assert(!strcmp(o->diag.veip_stage, "model"));
#endif
	puts("PASS: OEM ME171 association, TPID and three tag rows, all bytes and stale replies");
	start_profile(); check_ports(POINTER); done(VEIP_SKIPPED);
	start_profile(); o->diag.has_ext_vlan = true; verify_ports(); done(VEIP_SKIPPED);
	start_profile(); o->omci_zwrt_last = true; verify_ports(); done(VEIP_SKIPPED);
	start_profile(); verify_ports(); model("G1612A"); done(VEIP_SKIPPED);
	start_profile(); verify_ports(); model("G1612"); ack(0); done(VEIP_SKIPPED);
	probe(); ack(0); done(VEIP_EXISTS);
	probe(); ack(4); done(VEIP_SKIPPED);
	probe(); ack(5); ack(7); done(VEIP_EXISTS);
	probe(); ack(5); ack(3); done(VEIP_REJECTED);
	probe(); ack(5); ack(0); ack(3); done(VEIP_PARTIAL);
	probe(); ack(5); tick(); done(VEIP_TIMEOUT);
	probe(); ack(5); ack(0); tick(); done(VEIP_PARTIAL);
	puts("PASS: wrong port, model, marker, conflicts, refusal, partial success and ambiguous timeouts");
	return 0;
}
