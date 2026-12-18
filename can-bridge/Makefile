# Builds the CAN bridge. Linux only: needs SocketCAN headers,
# libwebsockets and json-c (Ubuntu: libwebsockets-dev libjson-c-dev).
#
#   make          build ./main_can
#   make clean    remove it

CC      ?= gcc
CFLAGS  ?= -Wall -Wextra -std=c11 -O2
LDLIBS  := -lwebsockets -ljson-c

main_can: main_can.c
	$(CC) $(CFLAGS) $< -o $@ $(LDLIBS)

clean:
	rm -f main_can

.PHONY: clean
