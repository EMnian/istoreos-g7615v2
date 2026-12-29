# SPDX-License-Identifier: GPL-2.0-only
"""Host-side validation shared by the two G7615 V2 FIT image profiles."""
import gzip
import hashlib
import struct
import zlib


def require(condition, message):
    if not condition:
        raise ValueError(message)


def align_four(offset):
    return (offset + 3) & ~3


def read_fdt(blob):
    magic, total, struct_at, strings_at, _, version, _, _, strings_size, struct_size = (
        struct.unpack_from(">10I", blob)
    )
    require(magic == 0xD00DFEED and version >= 17, "Invalid flattened device tree header")
    require(
        total <= len(blob) and struct_at + struct_size <= total and strings_at + strings_size <= total,
        "Truncated flattened device tree",
    )
    strings = blob[strings_at : strings_at + strings_size]
    cursor = struct_at
    limit = struct_at + struct_size
    stack = []
    nodes = {}
    while cursor < limit:
        (token,) = struct.unpack_from(">I", blob, cursor)
        cursor += 4
        if token == 1:  # FDT_BEGIN_NODE
            end = blob.index(b"\x00", cursor, limit)
            stack.append(blob[cursor:end].decode("ascii"))
            cursor = align_four(end + 1)
            path = "/" + "/".join(stack[1:])
            require(path not in nodes, f"Duplicate FDT node {path}")
            nodes[path] = {}
        elif token == 2:  # FDT_END_NODE
            stack.pop()
        elif token == 3:  # FDT_PROP
            size, name_at = struct.unpack_from(">2I", blob, cursor)
            end = cursor + 8 + size
            require(end <= limit, "Truncated FDT property")
            name_end = strings.index(b"\x00", name_at)
            name = strings[name_at:name_end].decode("ascii")
            path = "/" + "/".join(stack[1:])
            require(name not in nodes[path], f"Duplicate {path}/{name} property")
            nodes[path][name] = blob[cursor + 8 : end]
            cursor = align_four(end)
        elif token == 9:  # FDT_END
            require(not stack and "/" in nodes, "Unclosed FDT node or missing root")
            return nodes
        else:
            require(token == 4, f"Unknown FDT token {token}")  # FDT_NOP
    raise ValueError("Missing end-of-tree token")


def children(nodes, parent):
    prefix = parent + "/"
    return [path for path in nodes if path.startswith(prefix) and "/" not in path[len(prefix) :]]


def fit_payload(images, name, kind):
    props = images["/images/" + name.decode("ascii").rstrip("\x00")]
    require(props.get("type") == kind + b"\x00", f"FIT component has the wrong type: {name!r}")
    require(props.get("data"), f"FIT component has no embedded data: {name!r}")
    path = "/images/" + name.decode("ascii").rstrip("\x00")
    data = props["data"]
    hashes = {
        b"crc32\x00": struct.pack(">I", zlib.crc32(data)),
        b"sha1\x00": hashlib.sha1(data).digest(),
        b"sha256\x00": hashlib.sha256(data).digest(),
    }
    verified = set()
    for item in children(images, path):
        digest = images[item]
        algorithm = digest.get("algo")
        require(algorithm in hashes and digest.get("value") == hashes[algorithm],
                f"Invalid FIT component checksum: {item}")
        verified.add(algorithm)
    require(verified & {b"sha1\x00", b"sha256\x00"}, f"No FIT content hash at {path}")
    return props


def check_kernel(nodes, props):
    kernel = fit_payload(nodes, props["kernel"], b"kernel")
    require(kernel.get("arch") == b"arm64\x00" and kernel.get("compression") == b"gzip\x00",
            "Expected a gzip-compressed arm64 FIT kernel")
    image = gzip.decompress(kernel["data"])
    require(image[0x38:0x3C] == b"ARM\x64", "Invalid arm64 Image header")
    for key in ("load", "entry"):
        require(kernel.get(key) == struct.pack(">I", 0x80200000), f"Unexpected FIT {key} address")
    return image


def check_g7615_xpcs(image):
    """Check the native Image itself, independently of the DTS and Kconfig."""
    # These markers come from the platform match table and the private MDIO
    # bus created in pcs-xpcs-plat.c. A DT compatible or the core alone is insufficient.
    require(b"snps,dw-xpcs\0" in image and b"dwxpcs-%x\0" in image,
            "G7615V2 XPCS platform driver missing from kernel Image. "
            "Linux 7.4 requires CONFIG_PCS_XPCS_PLATFORM=y")
