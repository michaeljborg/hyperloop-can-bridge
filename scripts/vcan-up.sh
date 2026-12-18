#!/usr/bin/env bash
# Creates the three virtual CAN FD buses the bridge uses without hardware:
# vcan0 (states), vcan1 (sensors), vcan2 (internal). Safe to run again.
# Needs root and a kernel with the vcan module. Linux only.
set -euo pipefail

SUDO=""
if [ "$(id -u)" -ne 0 ]; then SUDO="sudo"; fi

if ! $SUDO modprobe vcan 2>/dev/null && ! grep -qw vcan /proc/modules 2>/dev/null; then
  echo "vcan isn't available in this kernel; virtual CAN buses can't be created." >&2
  exit 1
fi

for i in 0 1 2; do
  dev="vcan$i"
  if ! ip link show "$dev" >/dev/null 2>&1; then
    $SUDO ip link add dev "$dev" type vcan
  fi
  # mtu 72 makes the bus CAN FD, which the bridge writes
  $SUDO ip link set "$dev" mtu 72 up
  echo "$dev up"
done
