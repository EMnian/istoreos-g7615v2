// SPDX-License-Identifier: GPL-2.0-only
// Feed complete baseline frames to the r36 RX path. No hardware or sockets.
#include <assert.h>
#include <stdlib.h>
#include <sys/socket.h>
static ssize_t capture(int, const void *, size_t, int);
static ssize_t receive(int, void *, size_t, int);
#define send capture
#define recv receive
#include "src/omci_olt.c"

static struct fttr_ctx ctx;
static struct fttr_onu *o;
static struct zx201_omci_frame tx, rx, created[12];
static unsigned int resets, sends, port_reads, nports, mgmt_ports;
static bool queued;
static const char target[] = "TEST00000001";

void zx201_olt_open_service(struct fttr_ctx *c, struct fttr_onu *s)
{
	(void)c;
	(void)s;
	abort(); /* tests start after admission */
}

static ssize_t capture(int fd, const void *buf, size_t n, int flags)
{
	(void)fd;
	(void)flags;
	assert(n == sizeof(tx));
	memcpy(&tx, buf, n);
	assert(ntohs(tx.gem_be) == 1);
#ifndef TEST_VEIP
	assert(ntohs(tx.me_class_be) != 171);
#endif
	sends++;
	resets += tx.msg_type == OMCI_ACT_MIB_RESET;
	if (ntohs(tx.me_class_be) == 47U) {
		if (tx.msg_type == OMCI_ACT_GET) {
			assert(get16(tx.content) == 0xf000U && ntohs(tx.me_inst_be) != OMCI_BP_MGMT);
			port_reads++;
		} else if (tx.msg_type == OMCI_ACT_CREATE) {
			if (ntohs(tx.me_inst_be) == OMCI_BP_MGMT)
				mgmt_ports++;
			else {
				assert(nports < 12);
				created[nports++] = tx;
			}
		}
	}
	return (ssize_t)n;
}

static ssize_t receive(int fd, void *buf, size_t n, int flags)
{
	(void)fd;
	(void)flags;
	if (!queued) {
		errno = EAGAIN;
		return -1;
	}
	assert(n == sizeof(rx));
	memcpy(buf, &rx, n);
	queued = false;
	return (ssize_t)n;
}

static void deliver(struct zx201_omci_frame request, const uint8_t *data)
{
	rx = request;
	rx.msg_type = 0x20U | (request.msg_type & 31U);
	memset(rx.content, 0, sizeof(rx.content));
	if (data)
		memcpy(rx.content, data, sizeof(rx.content));
	queued = true;
	omci_olt_handle_rx(&ctx);
	assert(!queued);
}

static void ack(unsigned int code)
{
	uint8_t data[32] = {code};
	deliver(tx, data);
}

static void tick(void)
{
	o->prov_sent_ms = fttr_mono_ms() - 10000;
	(void)omci_olt_provision_tick(&ctx);
}

static void exhaust(void)
{
	struct zx201_omci_frame saved = tx;
	for (unsigned int i = 0; i < OMCI_RESENDS; ++i) {
		unsigned int before = sends;
		tick();
		assert(before + 1 == sends && !memcmp(&tx, &saved, sizeof(tx)));
	}
	tick();
}

static void begin(const char *selected, bool board, bool mgmt)
{
	memset(&ctx, 0, sizeof(ctx));
	ctx.cfg.enabled = ctx.laser_on = true;
	o = &ctx.onus[1];
	o->present = o->online = true;
	o->onu_id = o->omci_gem = 1;
	o->alloc_id = o->data_gem = 0x101;
	o->state = ONU_STATE_O5_OPERATION;
	o->auth_state = FTTR_AUTH_OK;
	ctx.native_auto = board ? FTTR_NATIVE_G7615V2 : FTTR_NATIVE_LEGACY;
	strcpy(o->sn, target);
	strcpy(ctx.cfg.omci_g1612_sn, selected);
	ctx.cfg.mgmt_enabled = mgmt;
#ifdef TEST_VEIP
	ctx.cfg.omci_g1612_veip = true;
#endif
	ctx.cfg.mgmt_vid = 4000;
	resets = sends = port_reads = nports = mgmt_ports = 0;
	assert(!omci_olt_provision_onu(&ctx, o));
	assert(tx.msg_type == OMCI_ACT_MIB_RESET && resets == 1);
	ack(0);
	assert(tx.msg_type == OMCI_ACT_MIB_UPLOAD);
}

static void upload(unsigned int total, unsigned int records, unsigned int unis, bool veip)
{
	uint8_t header[32] = {0};
	assert(tx.msg_type == OMCI_ACT_MIB_UPLOAD);
	put16(header, total);
	deliver(tx, header);
	for (unsigned int i = 0; i < records; i++) {
		uint8_t data[32] = {0};
		unsigned int cls = 6, inst = i;
		assert(tx.msg_type == OMCI_ACT_MIB_UPLOAD_NEXT && get16(tx.content) == i);
		if (i == 0) { cls = 262; inst = 0x8001; }
		else if (i <= unis) { cls = 11; inst = 0x100 + i; }
		else if (i == 10 && veip) { cls = 329; inst = 0x101; }
		else if (i == 11) { cls = 134; inst = 1; }
		else if (i == 12) { cls = 277; inst = 0x17; }
		put16(data, cls);
		put16(data + 2, inst);
		deliver(tx, data);
	}
}

static void configure(unsigned int reject_me, unsigned int inst, unsigned int code)
{
	unsigned int count = 0, hits = 0;
	while (o->prov_phase == OMCI_PROV_CONFIG && !o->diag.checking) {
		assert(++count < 60);
		if (ntohs(tx.me_class_be) == FTTR_ZWRT_ME) {
			uint8_t marker[32] = {0, 0xc0, 0, 'Z', 'W', 'R', 'T', 0, 1};
			deliver(tx, marker);
		} else if (ntohs(tx.me_class_be) == reject_me && ntohs(tx.me_inst_be) == inst) {
			hits++;
			ack(code);
		} else {
			ack(0);
		}
	}
	assert(hits == !!reject_me);
}

enum fault { GOOD, POINTER, ABSENT, MASK, UNSUPPORTED, ATTR_FAILED, SILENT };
static void check_ports(enum fault fault)
{
	assert(o->diag.check_total == nports && o->diag.checking);
	unsigned int saved_loss = o->omci_loss = 3;
	for (unsigned int i = 0; i < nports; i++) {
		uint8_t data[32] = {0, 0xf0, 0};
		assert(o->diag.checking && tx.msg_type == OMCI_ACT_GET);
#ifdef FTTR_OMCI_DIAG_V2
		assert(port_reads == i + 1U + o->diag.port_rechecked);
#else
		assert(port_reads == i + 1U);
#endif
		assert(tx.me_inst_be == created[i].me_inst_be);
		memcpy(data + 3, created[i].content, 6);
		if (i == 1) {
			struct zx201_omci_frame wrong = tx;
			wrong.tc_id_be ^= htons(1);
			deliver(wrong, data);
			wrong = tx;
			wrong.me_inst_be ^= htons(1);
			deliver(wrong, data);
			assert(port_reads == 2 && o->diag.check_ok == 1);
			if (fault == SILENT) { tick(); break; }
			if (fault == POINTER) data[8] ^= 1U;
			if (fault == ABSENT) data[0] = 5;
			if (fault == MASK) data[1] = 0xe0;
			if (fault == UNSUPPORTED) data[0] = 4;
			if (fault == ATTR_FAILED) data[0] = 9;
#ifdef FTTR_OMCI_DIAG_V2
			if (fault == POINTER || fault == ABSENT) {
				struct zx201_omci_frame stale = tx;
				deliver(tx, data);
				assert(tx.tc_id_be != stale.tc_id_be && tx.msg_type == OMCI_ACT_GET);
				assert(tx.me_inst_be == stale.me_inst_be && port_reads == 3U);
				deliver(stale, data);
				assert(port_reads == 3U && o->diag.recovery_count == 1U);
			}
#endif
		}
		deliver(tx, data);
	}
#ifdef FTTR_OMCI_DIAG_V2
	assert(o->diag.finished);
	if (o->diag.rejected || fault != GOOD || o->diag.issue) {
		assert(o->diag.failed && o->state == ONU_STATE_OMCI_DEGRADED);
		assert(o->diag.issue && !o->prov_phase);
	} else {
		assert(!o->diag.failed && o->state == ONU_STATE_OMCI_SYNCED);
	}
#else
	assert(o->diag.finished && !o->diag.failed && o->state == ONU_STATE_OMCI_SYNCED);
#endif
	assert(o->diag.check_ok + o->diag.check_unknown + o->diag.check_mismatch == nports);
	assert(o->diag.check_ok == (fault == SILENT ? 1 : nports - (fault != GOOD)));
	assert(o->diag.check_mismatch == (fault == POINTER || fault == ABSENT));
	assert(o->diag.check_inst == (fault == GOOD ? 0 : ntohs(created[1].me_inst_be)));
	assert(!o->omci_timeouts && o->omci_loss == saved_loss && resets == 1);
}

int main(void)
{
	for (int mode = 0; mode < 3; mode++) {
		begin(mode == 0 ? "" : mode == 1 ? "TEST00000002" : target, mode != 2, false);
		upload(403, 246, 1, true);
		exhaust();
		configure(47, 0x2101, 3);
		assert(!o->diag.guard && o->diag.mib_received == 246 && o->diag.mib_total == 403);
		assert(!o->diag.mib_retried && o->diag.rejected == 1 && o->diag.reject_result == 3);
#ifdef FTTR_OMCI_DIAG_V2
		assert(!port_reads && o->diag.failed && o->state == ONU_STATE_OMCI_DEGRADED);
		assert(!strcmp(o->diag.issue, "mib") && !o->diag.recovery_count);
#else
		assert(!port_reads && o->state == ONU_STATE_OMCI_SYNCED);
#endif
	}
	puts("PASS: no additional requests for disabled, other ONU or other board");

	begin(target, true, false);
	upload(403, 246, 2, true);
	struct zx201_omci_frame late = tx;
	ctx.cfg.omci_g1612_sn[0] = 0; /* reload applies to the next run */
	exhaust();
	assert(tx.msg_type == OMCI_ACT_MIB_UPLOAD && tx.tc_id_be != late.tc_id_be);
	assert(!o->omci_uni_cnt && !o->omci_has_veip && !o->omci_has_iphost);
	assert(!o->omci_tcont_seen && !o->omci_ds_queue && !o->prov_total);
	assert(o->diag.first_received == 246 && o->diag.first_total == 403);
	deliver(late, NULL);
	assert(tx.msg_type == OMCI_ACT_MIB_UPLOAD && !o->diag.mib_received);
	upload(403, 403, 1, false);
	configure(0, 0, 0);
	assert(o->omci_uni_cnt == 1 && !o->omci_has_veip && nports == 4);
	check_ports(GOOD);
	assert(o->diag.mib_received == 403 && o->prov_tries == 1);
#ifdef FTTR_HISTORY_SEC
	uint32_t lost, timeouts;
	fttr_count_events(o->events, fttr_mono_sec(), &lost, &timeouts);
	assert(!lost && timeouts == 1);
#endif
	puts("PASS: 246/403 then 403/403, no stale data, no additional reset");

	for (int fail = 0; fail < 4; ++fail) {
		begin(target, true, false);
		for (int attempt = 0; attempt < 2; ++attempt) {
			if (fail == 0) { upload(403, 246, 1, true); exhaust(); }
			if (fail == 1) exhaust();
			if (fail == 2) upload(0, 0, 0, false);
			if (fail == 3) upload(4097, 0, 0, false);
		}
		assert(o->diag.finished && o->diag.failed && o->diag.mib_stopped);
		assert(!nports && !port_reads && o->state == ONU_STATE_O5_OPERATION && !o->prov_phase);
		assert(!o->omci_timeouts && resets == 1);
		assert(o->diag.mib_total == (fail == 0 ? 403 : fail == 3 ? 4097 : 0));
#ifdef FTTR_OMCI_DIAG_V2
		assert(o->diag.recover_at_ms && o->diag.recovery_count == 1);
		unsigned int sent = sends;
		assert(omci_olt_provision_tick(&ctx) && sends == sent);
		o->diag.recover_at_ms = 1;
		assert(omci_olt_provision_tick(&ctx));
		assert(tx.msg_type == OMCI_ACT_MIB_UPLOAD);
		assert(!o->diag.recover_at_ms && o->diag.recovery_count == 2);
		if (!fail) {
			upload(403, 403, 1, true);
			configure(0, 0, 0);
			check_ports(GOOD);
			assert(!o->diag.failed && !o->diag.issue && !o->diag.mib_stopped);
		} else {
			upload(0, 0, 0, false);
			assert(o->diag.mib_stopped && !o->diag.recover_at_ms);
			assert(!omci_olt_provision_tick(&ctx) && o->diag.recovery_count == 2);
		}
		assert(o->prov_tries == 1 && resets == 1);
#endif
		omci_olt_onu_forget(o);
		assert(!o->diag.active && !o->diag.mib_stopped);
	}
	puts("PASS: persistent interruption, silent upload, zero and oversize lists stop safely");

	for (enum fault f = GOOD; f <= SILENT; ++f) {
		begin(target, true, false);
		upload(403, 403, 8, true);
		configure(47, 0x101, f == GOOD ? 7 : 3);
		assert(nports == 12 && o->diag.rejected == (f != GOOD));
		if (f != GOOD)
			assert(o->diag.reject_me == 47 && o->diag.reject_inst == 0x101);
		check_ports(f);
	}
	puts("PASS: 12 ports, pointer, instance, mask, class, failed attributes, silent GET and wrong TID");

#ifdef FTTR_OMCI_DIAG_V2
	for (int lost = 0; lost < 4; ++lost) {
		begin(target, true, false);
		upload(0, 0, 0, false);
		upload(0, 0, 0, false);
		if (lost == 0) o->blocked = true;
		if (lost == 1) ctx.cfg.omci_g1612_sn[0] = 0;
		if (lost == 2) ctx.laser_on = false;
		if (lost == 3) ctx.cfg.omci_g1612_veip = true;
		unsigned int before = sends;
		o->diag.recover_at_ms = 1;
		assert(!omci_olt_provision_tick(&ctx));
		assert(!o->diag.recover_at_ms && !o->prov_phase && before == sends);
	}
	puts("PASS: delayed clean snapshot, bounded recovery and cancellation on eligibility loss");
	for (int bad = 0; bad < 4; ++bad) {
		begin("", true, false);
		upload(403, 403, bad != 0, false);
		if (!bad) configure(0, 0, 0);
		else if (bad == 1) configure(11, 0x101, 7);
		else if (bad == 2) configure(45, OMCI_BRIDGE, 3);
		else configure(47, 0x102, 3);
		assert(o->state == ONU_STATE_OMCI_DEGRADED && o->diag.failed);
		assert(!strcmp(o->diag.issue, bad ? "rejected" : "no_port"));
	}
	puts("PASS: no UNI/VEIP, refused ME45, broadcast ME47 or Set code 7 never report synced");
#endif
	begin(target, true, true);
	upload(403, 403, 1, true);
	configure(0, 0, 0);
	assert(mgmt_ports == 1 && nports == 5 && o->omci_mgmt_state == FTTR_MGMT_PROVISIONED);
	check_ports(GOOD);
	assert(o->omci_mgmt_state == FTTR_MGMT_PROVISIONED);
	o->telemetry_turn = 1;
	assert(!omci_olt_poll_onu_telemetry(&ctx, o));
	assert(ntohs(tx.me_class_be) == 2);
	ack(0);
	assert(ntohs(tx.me_class_be) == 268 && o->mib_check);
	ack(0);
	assert(!o->mib_check && o->state == ONU_STATE_OMCI_SYNCED);
	puts("PASS: management VLAN preserved and zero MIB counter still audits ME268");

	begin(target, true, false);
	upload(403, 403, 1, true);
	configure(268, 0x101, 3);
	assert(!port_reads && o->diag.failed && o->diag.finished && o->state == ONU_STATE_O5_OPERATION);
	begin(target, true, false);
	upload(403, 403, 1, true);
	exhaust();
	assert(o->diag.failed && o->omci_timeouts == 1 && !o->diag.mib_stopped);
#ifdef FTTR_HISTORY_SEC
	fttr_count_events(o->events, fttr_mono_sec(), &lost, &timeouts);
	assert(!lost && timeouts == 1);
	/* A successful ME 11 reply distinguishes an unknown rate from link down. */
	o->telemetry_turn = 2;
	assert(!omci_olt_poll_onu_telemetry(&ctx, o));
	assert(ntohs(tx.me_class_be) == 11);
	uint8_t attr[32] = {0, 0x46, 0, 0xff, 0, 0xff};
	deliver(tx, attr);
	assert(o->unis[0].observed_mono && o->unis[0].link_up && !o->unis[0].speed_mbps && !o->unis[0].max_speed_mbps);
	attr[3] = 0x32;
	attr[5] = 0x02;
	deliver(tx, attr);
	assert(o->unis[0].speed_mbps == 100 && o->unis[0].max_speed_mbps == 2500);
	attr[4] = 0xff;
	deliver(tx, attr);
	assert(!o->unis[0].observed_mono);
	puts("PASS: ME 11 unknown capability, unresolved operation and 100/2500 negotiation");
	puts("PASS: retry exhaustion counted once per MIB or business timeout, independent of recovery");
#endif
	puts("PASS: mandatory rejection and ordinary configuration timeout keep r36 failure paths");
	return 0;
}
