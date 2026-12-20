/*
 * Minimal WebKitGTK + gtk4-layer-shell spike for misty-webdesk.
 *
 * This is intentionally a throwaway validation harness, not the final host:
 * it creates one layer-shell window, loads one page URL in a WebKitWebView,
 * and forwards page script messages to stdout so tests can observe load,
 * focus, input, and IME events.
 */
#include <gtk/gtk.h>
#include <gtk4-layer-shell.h>
#include <jsc/jsc.h>
#include <webkit/webkit.h>

#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

typedef struct {
    char *url;
    char *namespace;
    char *keyboard;
    GtkLayerShellLayer layer;
    guint anchor_mask; /* bit0=left, bit1=right, bit2=top, bit3=bottom */
    int width;
    int height;
    int margin_top;
    int margin_right;
    int margin_bottom;
    int margin_left;
    int exclusive_zone;
} SpikeOptions;

static SpikeOptions opts = {
    .url = NULL,
    .namespace = NULL,
    .keyboard = NULL,
    .layer = GTK_LAYER_SHELL_LAYER_TOP,
    .anchor_mask = (1u << 0) | (1u << 1) | (1u << 2),
    .width = 0,
    .height = 72,
    .margin_top = 0,
    .margin_right = 0,
    .margin_bottom = 0,
    .margin_left = 0,
    .exclusive_zone = 0,
};

static GtkWidget *g_web_view = NULL;

static void log_line(const char *fmt, ...) {
    va_list args;
    va_start(args, fmt);
    char *message = g_strdup_vprintf(fmt, args);
    va_end(args);
    g_print("SPIKE: %s\n", message);
    g_free(message);
    fflush(stdout);
}

static gboolean parse_layer(const char *value, GtkLayerShellLayer *out) {
    if (g_strcmp0(value, "background") == 0) {
        *out = GTK_LAYER_SHELL_LAYER_BACKGROUND;
    } else if (g_strcmp0(value, "bottom") == 0) {
        *out = GTK_LAYER_SHELL_LAYER_BOTTOM;
    } else if (g_strcmp0(value, "top") == 0) {
        *out = GTK_LAYER_SHELL_LAYER_TOP;
    } else if (g_strcmp0(value, "overlay") == 0) {
        *out = GTK_LAYER_SHELL_LAYER_OVERLAY;
    } else {
        return FALSE;
    }
    return TRUE;
}

static gboolean parse_anchors(const char *value, guint *mask) {
    guint result = 0;
    char **parts = g_strsplit(value, ",", -1);
    for (char **p = parts; p && *p; p++) {
        char *item = g_strstrip(g_strdup(*p));
        if (g_ascii_strcasecmp(item, "all") == 0) {
            result = 0xf;
        } else if (g_ascii_strcasecmp(item, "left") == 0) {
            result |= 1u << 0;
        } else if (g_ascii_strcasecmp(item, "right") == 0) {
            result |= 1u << 1;
        } else if (g_ascii_strcasecmp(item, "top") == 0) {
            result |= 1u << 2;
        } else if (g_ascii_strcasecmp(item, "bottom") == 0) {
            result |= 1u << 3;
        } else if (*item) {
            g_free(item);
            g_strfreev(parts);
            return FALSE;
        }
        g_free(item);
    }
    g_strfreev(parts);
    *mask = result;
    return TRUE;
}

static void print_usage(const char *argv0) {
    g_print(
        "Usage: %s --url URL [options]\n"
        "  --url URL              Page URL to load (required)\n"
        "  --namespace NAME       layer-shell namespace (default webdesk-spike)\n"
        "  --layer LAYER          background|bottom|top|overlay (default top)\n"
        "  --anchor LIST          comma list: all|left,right,top,bottom (default left,right,top)\n"
        "  --width N              layer default width (0 = unconstrained)\n"
        "  --height N             layer default height (default 72)\n"
        "  --exclusive-zone N     -1 = auto, 0 = none, positive = px\n"
        "  --keyboard MODE        none|on_demand|exclusive (default none)\n"
        "  --margin-top N / --margin-right N / --margin-bottom N / --margin-left N\n",
        argv0);
}

static gboolean parse_args(int argc, char **argv) {
    for (int i = 1; i < argc; i++) {
        const char *arg = argv[i];
        if (g_strcmp0(arg, "--help") == 0 || g_strcmp0(arg, "-h") == 0) {
            print_usage(argv[0]);
            exit(0);
        }
        if (i + 1 >= argc) {
            g_printerr("missing value for %s\n", arg);
            return FALSE;
        }
        const char *value = argv[++i];
        if (g_strcmp0(arg, "--url") == 0) {
            g_free(opts.url);
            opts.url = g_strdup(value);
        } else if (g_strcmp0(arg, "--namespace") == 0) {
            g_free(opts.namespace);
            opts.namespace = g_strdup(value);
        } else if (g_strcmp0(arg, "--keyboard") == 0) {
            g_free(opts.keyboard);
            opts.keyboard = g_strdup(value);
        } else if (g_strcmp0(arg, "--layer") == 0) {
            if (!parse_layer(value, &opts.layer)) {
                g_printerr("invalid layer: %s\n", value);
                return FALSE;
            }
        } else if (g_strcmp0(arg, "--anchor") == 0) {
            if (!parse_anchors(value, &opts.anchor_mask)) {
                g_printerr("invalid anchor list: %s\n", value);
                return FALSE;
            }
        } else if (g_strcmp0(arg, "--width") == 0) {
            opts.width = atoi(value);
        } else if (g_strcmp0(arg, "--height") == 0) {
            opts.height = atoi(value);
        } else if (g_strcmp0(arg, "--exclusive-zone") == 0) {
            opts.exclusive_zone = atoi(value);
        } else if (g_strcmp0(arg, "--margin-top") == 0) {
            opts.margin_top = atoi(value);
        } else if (g_strcmp0(arg, "--margin-right") == 0) {
            opts.margin_right = atoi(value);
        } else if (g_strcmp0(arg, "--margin-bottom") == 0) {
            opts.margin_bottom = atoi(value);
        } else if (g_strcmp0(arg, "--margin-left") == 0) {
            opts.margin_left = atoi(value);
        } else {
            g_printerr("unknown option: %s\n", arg);
            return FALSE;
        }
    }
    if (!opts.url || !*opts.url) {
        g_printerr("--url is required\n");
        return FALSE;
    }
    if (!opts.namespace) {
        opts.namespace = g_strdup("webdesk-spike");
    }
    if (!opts.keyboard) {
        opts.keyboard = g_strdup("none");
    }
    if (g_strcmp0(opts.keyboard, "none") != 0 &&
        g_strcmp0(opts.keyboard, "on_demand") != 0 &&
        g_strcmp0(opts.keyboard, "exclusive") != 0) {
        g_printerr("invalid keyboard mode: %s\n", opts.keyboard);
        return FALSE;
    }
    return TRUE;
}

static GtkLayerShellKeyboardMode keyboard_mode(void) {
    if (g_strcmp0(opts.keyboard, "exclusive") == 0) {
        return GTK_LAYER_SHELL_KEYBOARD_MODE_EXCLUSIVE;
    }
    if (g_strcmp0(opts.keyboard, "on_demand") == 0) {
        return GTK_LAYER_SHELL_KEYBOARD_MODE_ON_DEMAND;
    }
    return GTK_LAYER_SHELL_KEYBOARD_MODE_NONE;
}

static void on_script_message(WebKitUserContentManager *manager,
                              JSCValue *value,
                              gpointer user_data) {
    (void)manager;
    (void)user_data;
    char *text = jsc_value_to_string(value);
    if (text) {
        log_line("message=%s", text);
        g_free(text);
    } else {
        log_line("message=<null>");
    }
}

static void on_load_changed(WebKitWebView *view, WebKitLoadEvent event, gpointer user_data) {
    (void)view;
    (void)user_data;
    const char *name = "unknown";
    switch (event) {
        case WEBKIT_LOAD_STARTED: name = "started"; break;
        case WEBKIT_LOAD_REDIRECTED: name = "redirected"; break;
        case WEBKIT_LOAD_COMMITTED: name = "committed"; break;
        case WEBKIT_LOAD_FINISHED: name = "finished"; break;
        default: break;
    }
    log_line("load=%s", name);
}

static gboolean on_load_failed(WebKitWebView *view,
                               WebKitLoadEvent event,
                               gchar *failing_uri,
                               GError *error,
                               gpointer user_data) {
    (void)view;
    (void)event;
    (void)user_data;
    log_line("load-failed uri=%s error=%s", failing_uri ? failing_uri : "(null)",
             error ? error->message : "(null)");
    return FALSE;
}

static void on_web_process_terminated(WebKitWebView *view,
                                      WebKitWebProcessTerminationReason reason,
                                      gpointer user_data) {
    (void)user_data;
    log_line("web-process-terminated reason=%d reloading", (int)reason);
    webkit_web_view_reload(view);
}

static void on_window_map(GtkWidget *widget, gpointer user_data) {
    (void)widget;
    (void)user_data;
    log_line("window=map");
}

static void on_window_unmap(GtkWidget *widget, gpointer user_data) {
    (void)widget;
    (void)user_data;
    log_line("window=unmap");
}

static void on_window_destroy(GtkWidget *widget, gpointer user_data) {
    (void)widget;
    (void)user_data;
    log_line("window=destroy");
}

static void activate(GtkApplication *app, gpointer user_data) {
    (void)user_data;
    log_line("layer-shell-supported=%s protocol-version=%u",
             gtk_layer_is_supported() ? "yes" : "no",
             gtk_layer_get_protocol_version());

    GtkWindow *window = GTK_WINDOW(gtk_application_window_new(app));
    gtk_window_set_title(window, "webdesk-spike");
    if (opts.width > 0 || opts.height > 0) {
        gtk_window_set_default_size(window, opts.width, opts.height);
    }

    /* Must run before the window is realized. */
    gtk_layer_init_for_window(window);
    gtk_layer_set_namespace(window, opts.namespace);
    gtk_layer_set_layer(window, opts.layer);
    gtk_layer_set_anchor(window, GTK_LAYER_SHELL_EDGE_LEFT, (opts.anchor_mask & (1u << 0)) != 0);
    gtk_layer_set_anchor(window, GTK_LAYER_SHELL_EDGE_RIGHT, (opts.anchor_mask & (1u << 1)) != 0);
    gtk_layer_set_anchor(window, GTK_LAYER_SHELL_EDGE_TOP, (opts.anchor_mask & (1u << 2)) != 0);
    gtk_layer_set_anchor(window, GTK_LAYER_SHELL_EDGE_BOTTOM, (opts.anchor_mask & (1u << 3)) != 0);
    gtk_layer_set_margin(window, GTK_LAYER_SHELL_EDGE_TOP, opts.margin_top);
    gtk_layer_set_margin(window, GTK_LAYER_SHELL_EDGE_RIGHT, opts.margin_right);
    gtk_layer_set_margin(window, GTK_LAYER_SHELL_EDGE_BOTTOM, opts.margin_bottom);
    gtk_layer_set_margin(window, GTK_LAYER_SHELL_EDGE_LEFT, opts.margin_left);
    if (opts.exclusive_zone < 0) {
        gtk_layer_auto_exclusive_zone_enable(window);
    } else {
        gtk_layer_set_exclusive_zone(window, opts.exclusive_zone);
    }
    gtk_layer_set_keyboard_mode(window, keyboard_mode());

    GtkWidget *view = GTK_WIDGET(webkit_web_view_new());
    g_web_view = view;
    WebKitUserContentManager *ucm = webkit_web_view_get_user_content_manager(WEBKIT_WEB_VIEW(view));
    g_signal_connect(ucm, "script-message-received::webdesk", G_CALLBACK(on_script_message), NULL);
    if (!webkit_user_content_manager_register_script_message_handler(ucm, "webdesk", NULL)) {
        log_line("register-message-handler=failed");
    }

    WebKitSettings *settings = webkit_web_view_get_settings(WEBKIT_WEB_VIEW(view));
    webkit_settings_set_enable_javascript(settings, TRUE);
    webkit_settings_set_enable_developer_extras(settings, FALSE);

    g_signal_connect(view, "load-changed", G_CALLBACK(on_load_changed), NULL);
    g_signal_connect(view, "load-failed", G_CALLBACK(on_load_failed), NULL);
    g_signal_connect(view, "web-process-terminated", G_CALLBACK(on_web_process_terminated), NULL);
    g_signal_connect(window, "map", G_CALLBACK(on_window_map), NULL);
    g_signal_connect(window, "unmap", G_CALLBACK(on_window_unmap), NULL);
    g_signal_connect(window, "destroy", G_CALLBACK(on_window_destroy), NULL);

    gtk_window_set_child(window, view);
    gtk_window_present(window);
    log_line("loading url=%s", opts.url);
    webkit_web_view_load_uri(WEBKIT_WEB_VIEW(view), opts.url);
}

int main(int argc, char **argv) {
    setvbuf(stdout, NULL, _IOLBF, 0);
    setvbuf(stderr, NULL, _IOLBF, 0);
    if (!parse_args(argc, argv)) {
        print_usage(argv[0]);
        return 2;
    }

    GtkApplication *app = gtk_application_new("org.misty.WebdeskSpike", G_APPLICATION_NON_UNIQUE);
    g_signal_connect(app, "activate", G_CALLBACK(activate), NULL);
    char *app_argv[] = { argv[0], NULL };
    int status = g_application_run(G_APPLICATION(app), 1, app_argv);
    g_object_unref(app);
    g_free(opts.url);
    g_free(opts.namespace);
    g_free(opts.keyboard);
    return status;
}
