CC ?= cc
PKG_CONFIG ?= pkg-config
CFLAGS ?= -O2 -Wall -Wextra -Wno-unused-parameter
PKGS = gtk4 webkitgtk-6.0 gtk4-layer-shell-0

all: webdesk-spike

webdesk-spike: webdesk_spike.c
	$(CC) $(CFLAGS) $< $(shell $(PKG_CONFIG) --cflags --libs $(PKGS)) -o $@

clean:
	rm -f webdesk-spike

.PHONY: all clean
