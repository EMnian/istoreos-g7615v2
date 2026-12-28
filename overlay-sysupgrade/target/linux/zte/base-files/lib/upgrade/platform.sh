#!/bin/sh
# SPDX-License-Identifier: GPL-2.0-only
# An upgrade of a working G7615V2 OpenWrt installation only.
REQUIRE_IMAGE_METADATA=1
RAMFS_COPY_BIN="${RAMFS_COPY_BIN:-} flash_erase nanddump nandwrite sha256sum head mktemp jsonfilter"

g7615_partition() {
	local index path flags
	index="$(find_mtd_index "$1")"
	case "$index" in ''|*[!0-9]*) return 1 ;; esac
	path="/sys/class/mtd/mtd$index"
	[ "$(cat "$path/name")" = "$1" ] &&
		[ "$(cat "$path/type")" = nand ] &&
		[ "$(cat "$path/offset")" = "$2" ] &&
		[ "$(cat "$path/size")" = "$3" ] &&
		[ "$(cat "$path/erasesize")" = 131072 ] || return 1
	flags="$(cat "$path/flags")" || return 1
	[ "$((flags & 0x400))" -ne 0 ]
}

g7615_layout() {
	case "$(board_name)" in
		zte,g7615v2|zte,zxhn-g7615v2) ;;
		*) return 1 ;;
	esac
	# The original A/B layout overlaps the new layout. Never migrate it here.
	[ -r /proc/mtd ] || return 1
	if grep -Eq '"(kernel[12]|rootfs[12]|framework1?|plugin_data)"' /proc/mtd; then
		return 1
	fi
	g7615_partition kernel "$((0x01700000))" "$((0x01000000))" &&
		g7615_partition ubi "$((0x02700000))" "$((0x0d800000))" &&
		[ "$(cat /sys/class/ubi/ubi0/mtd_num)" = "$(find_mtd_index ubi)" ] &&
		[ "$(cat /sys/class/ubi/ubi0/ro_mode)" = 0 ]
}

g7615_capacity() {
	local bad blocks leb vol name count root=0 overlay=0 backup="${3:-0}"
	bad="$(cat "/sys/class/mtd/mtd$(find_mtd_index kernel)/bad_blocks")" || return 1
	case "$bad" in ''|*[!0-9]*) return 1 ;; esac
	[ "$1" -le "$((16777216 - bad * 131072))" ] || return 1
	# Only rootfs and rootfs_data are replaceable. Exclude other volumes and
	# keep 32 logical eraseblocks available for the new writable overlay.
	blocks="$(cat /sys/class/ubi/ubi0/avail_eraseblocks)" || return 1
	leb="$(cat /sys/class/ubi/ubi0/eraseblock_size)" || return 1
	case "$blocks" in ''|*[!0-9]*) return 1 ;; esac
	case "$leb" in ''|*[!0-9]*) return 1 ;; esac
	[ "$leb" -gt 0 ] || return 1
	for vol in /sys/class/ubi/ubi0_*; do
		name="$(cat "$vol/name")" || return 1
		case "$name" in
			rootfs) root=1 ;;
			rootfs_data) overlay=1 ;;
			kernel) return 1 ;;
			*) continue ;;
		esac
		count="$(cat "$vol/reserved_ebs")" || return 1
		case "$count" in ''|*[!0-9]*) return 1 ;; esac
		blocks=$((blocks + count))
	done
	[ "$root" = 1 ] && [ "$overlay" = 1 ] &&
		[ "$(( ($2 + leb - 1) / leb + (backup + leb - 1) / leb + 32 ))" -le "$blocks" ]
}

g7615_check_metadata() {
	local metadata
	metadata="$(fwtool -q -i - "$1")" || return 1
	[ "$(printf '%s\n' "$metadata" | jsonfilter -e '@.g7615v2_upgrade')" = ubi-root-first-v1 ]
}

platform_check_image() {
	local dir=sysupgrade-zte_g7615v2 kernel root
	# validate_firmware_image uses status 74 for non-forceable failures.
	[ "${FWTOOL_SIGNATURE:-0}" = 0 ] && [ "${FWTOOL_DEVICE_MATCH:-0}" = 0 ] || return 74
	g7615_check_metadata "$1" || {
		echo 'G7615V2 requires an iStoreOS image built for the current NAND upgrader.' >&2
		return 74
	}
	g7615_layout || {
		echo 'G7615V2 requires an existing writable kernel/UBI installation.' >&2
		return 74
	}
	[ "$(tar tf "$1" 2>/dev/null)" = "$(printf '%s\n' "$dir/" "$dir/CONTROL" "$dir/kernel" "$dir/root")" ] &&
		[ "$(tar xOf "$1" "$dir/CONTROL")" = 'BOARD=zte_g7615v2' ] || return 74
	kernel="$(tar xOf "$1" "$dir/kernel" | wc -c)"
	root="$(tar xOf "$1" "$dir/root" | wc -c)"
	[ "$kernel" -ge 40 ] && [ "$root" -ge 96 ] &&
		g7615_capacity "$kernel" "$root" &&
		[ "$(identify_tar "$1" cat "$dir/kernel")" = fit ] &&
		[ "$(identify_tar "$1" cat "$dir/root")" = squashfs ] &&
		nand_verify_tar_file "$1" cat || return 74
}

g7615_stage2_ready() {
	[ -r /proc/self/mountinfo ] || return 1
	awk -v old_overlay="${1:-}" '
		{
			for (i = 7; i <= NF && $i != "-"; i++) {}
			if (i + 3 > NF) { bad = 1; next }
			fs = $(i + 1)
			if ($5 == "/") {
				roots++
				if (fs != "tmpfs" && fs != "ramfs") bad = 1
			}
			if ($5 == "/tmp" && fs != "tmpfs" && fs != "ramfs") bad = 1
			if (old_overlay != "" && $5 == "/overlay" && fs == "ubifs" &&
			    ($(i + 2) == old_overlay || $(i + 2) == "ubi0:rootfs_data")) {
				if (++overlays > 1) bad = 1
				next
			}
			if (fs == "overlay" || fs == "ubifs" || fs == "squashfs" ||
			    $5 ~ /^\/(overlay|rom|ext_overlay|mnt)(\/|$)/) bad = 1
		}
		END { exit (bad || roots != 1) }
	' /proc/self/mountinfo
}

g7615_release_old_mounts() {
	local overlay
	g7615_stage2_ready && return 0
	# iStoreOS stage2 moves /overlay into RAM and skips unmount when a
	# backup was requested. The archive is already available under /tmp.
	overlay="$(nand_find_volume ubi0 rootfs_data)"
	[ -n "$overlay" ] && g7615_stage2_ready "/dev/$overlay" &&
		umount /overlay && g7615_stage2_ready
}

g7615_upgrade_hold() {
	local work="$1"
	shift
	echo "G7615V2 upgrade failed: $*" >&2
	echo "Flash may be incomplete. Keep power on. Recovery files are in $work." >&2
	sync
	# upgraded is PID 1 and reboots when this script exits. Keep it waiting
	# and make the RAM filesystem and flash tools available at the console.
	while :; do
		[ ! -c /dev/console ] || /bin/busybox ash -i </dev/console >/dev/console 2>&1
		sleep 2
	done
}

g7615_sha256() {
	local result
	result="$(sha256sum "$@")" || return 1
	printf '%s\n' "${result%% *}"
}

g7615_prepare_upgrade() {
	local image="$1" work="$2" backup="$3"
	local dir=sysupgrade-zte_g7615v2 backup_size=0 memory

	if [ -n "$backup" ]; then
		case "$backup" in /tmp/*) ;; *) return 1 ;; esac
		[ -s "$backup" ] && tar -tzf "$backup" >/dev/null || return 1
		backup_size="$(wc -c < "$backup")" || return 1
	fi
	memory="$(awk '$1 == "MemAvailable:" { print $2 }' /proc/meminfo)"
	[ -n "$memory" ] && [ "$((memory * 1024))" -ge "$(( $(wc -c < "$image") + backup_size + 32 * 1024 * 1024 ))" ] || {
		echo 'G7615V2: not enough free RAM to stage and verify the image.' >&2
		return 1
	}
	tar xOf "$image" "$dir/kernel" > "$work/kernel.itb" &&
		tar xOf "$image" "$dir/root" > "$work/root.squashfs" || return 1
	[ -z "$backup" ] || cp "$backup" "$work/sysupgrade.tgz" || return 1
	g7615_capacity "$(wc -c < "$work/kernel.itb")" "$(wc -c < "$work/root.squashfs")" "$backup_size"
}

g7615_save_backup() {
	local work="$1" data expected actual saved=0
	[ -f "$work/sysupgrade.tgz" ] || return 0
	data="$(nand_find_volume ubi0 rootfs_data)"
	[ -n "$data" ] && mkdir -p "$work/overlay" &&
		expected="$(g7615_sha256 "$work/sysupgrade.tgz")" &&
		mount -t ubifs "/dev/$data" "$work/overlay" || return 1
	if cp "$work/sysupgrade.tgz" "$work/overlay/sysupgrade.tgz" && sync &&
		actual="$(g7615_sha256 "$work/overlay/sysupgrade.tgz")" && [ "$actual" = "$expected" ]; then
		saved=1
	fi
	umount "$work/overlay" && [ "$saved" = 1 ]
}

g7615_upgrade() {
	local image="$1" work rootvol datavol root_size root_hash kernel_hash kernel_device pages readback tool
	local ubi_mtd="$(find_mtd_index ubi)"
	local backup="${UPGRADE_BACKUP:-}"
	local kernel_index="$(find_mtd_index kernel)"

	for tool in head sha256sum mktemp flash_erase nandwrite nanddump ubiblock ubidetach ubiattach ubirmvol ubimkvol ubiupdatevol; do
		command -v "$tool" >/dev/null || {
			echo "G7615V2: missing upgrade tool $tool." >&2
			return 74
		}
	done
	kernel_device="/dev/mtd$kernel_index"
	[ -c "$kernel_device" ] && [ -c /dev/ubi0 ] || return 74
	work="$(mktemp -d /tmp/g7615-upgrade.XXXXXX)" || return 74
	if ! g7615_prepare_upgrade "$image" "$work" "$backup" ||
		! root_hash="$(g7615_sha256 "$work/root.squashfs")" ||
		! kernel_hash="$(g7615_sha256 "$work/kernel.itb")"; then
		echo 'G7615V2: unable to stage the image or configuration backup.' >&2
		rm -rf "$work"
		return 74
	fi
	root_size="$(wc -c < "$work/root.squashfs")"
	pages=$(( ($(wc -c < "$work/kernel.itb") + 2047) / 2048 * 2048 ))
	rootvol="$(nand_find_volume ubi0 rootfs)"
	datavol="$(nand_find_volume ubi0 rootfs_data)"
	# Detaching is a definitive check for references hidden by lazy unmounts.
	# Reattach only the checked MTD. Do not format it or touch other volumes.
	if [ -z "$rootvol" ] || [ -z "$datavol" ] ||
		! nand_remove_ubiblock "$rootvol" || ! nand_remove_ubiblock "$datavol" ||
		! ubidetach -m "$ubi_mtd" || ! ubiattach -m "$ubi_mtd" -d 0 ||
		! g7615_layout || ! nand_remove_ubiblock "$rootvol"; then
		echo 'G7615V2: old UBI could not be released and reattached. Rootfs and kernel are untouched.' >&2
		rm -rf "$work"
		return 74
	fi

	ubirmvol /dev/ubi0 -N rootfs_data || g7615_upgrade_hold "$work" 'could not remove rootfs_data'
	ubirmvol /dev/ubi0 -N rootfs || g7615_upgrade_hold "$work" 'could not remove rootfs'
	ubimkvol /dev/ubi0 -N rootfs -s "$root_size" || g7615_upgrade_hold "$work" 'could not create rootfs'
	rootvol="$(nand_find_volume ubi0 rootfs)"
	if [ -z "$rootvol" ] || ! nand_remove_ubiblock "$rootvol" ||
		! ubiupdatevol "/dev/$rootvol" "$work/root.squashfs" ||
		[ "$(head -c "$root_size" "/dev/$rootvol" | g7615_sha256)" != "$root_hash" ]; then
		g7615_upgrade_hold "$work" 'rootfs write or read-back failed'
	fi
	echo "G7615V2 rootfs SHA-256 verified: $root_hash"
	ubimkvol /dev/ubi0 -N rootfs_data -m || g7615_upgrade_hold "$work" 'could not create rootfs_data'
	g7615_save_backup "$work" || g7615_upgrade_hold "$work" 'configuration copy or read-back failed'
	[ ! -f "$work/sysupgrade.tgz" ] || echo 'G7615V2 configuration backup verified on rootfs_data'

	if ! flash_erase "$kernel_device" 0 0 || ! nandwrite -q -p "$kernel_device" "$work/kernel.itb" ||
		! sync || ! nanddump -q --omitoob --bb=skipbad -l "$pages" "$kernel_device" > "$work/kernel.readback"; then
		g7615_upgrade_hold "$work" 'kernel write or read-back failed'
	fi
	readback="$(head -c "$(wc -c < "$work/kernel.itb")" "$work/kernel.readback" | g7615_sha256)"
	[ "$readback" = "$kernel_hash" ] || g7615_upgrade_hold "$work" 'kernel read-back checksum mismatch'
	echo "G7615V2 kernel SHA-256 verified: $kernel_hash"
	# Successful return lets the standard do_stage2 finish and reboot.
	return 0
}

platform_do_upgrade() {
	platform_check_image "$1" || return 74
	g7615_release_old_mounts || {
		echo 'G7615V2 upgrade aborted before NAND writes: old filesystems may still be mounted.' >&2
		return 74
	}
	g7615_upgrade "$1"
}
