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
	assert(o->state == ONU_STATE_OMCI_SYNCED && resets == 1 && !o->omci_timeouts);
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
	done(VEIP_APPLIED);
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
