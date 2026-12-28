#!/bin/sh
# SPDX-License-Identifier: GPL-2.0-only

platform_check_image() {
	echo 'This G7615 V2 RAM image does not support writing flash.' >&2
	# validate_firmware_image treats status 74 as a non-forceable rejection.
	return 74
}

platform_do_upgrade() {
	platform_check_image
}
