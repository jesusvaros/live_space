package com.livespace.app.referrer;

import com.android.installreferrer.api.InstallReferrerClient;
import com.android.installreferrer.api.InstallReferrerStateListener;
import com.android.installreferrer.api.ReferrerDetails;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Play Install Referrer: the `referrer=` of the Google Play link the app was
 * installed from. A shared concert puts the concert and who shared it there,
 * so the first launch can open that concert
 * (src/features/share/installReferrer.ts).
 *
 * getReferrer(): { referrer, clickSeconds, installBeginSeconds }. An organic
 * install answers "utm_source=google-play&utm_medium=organic". Rejects when
 * the Play Store is missing or does not answer; the app then asks again on
 * the next launch.
 */
@CapacitorPlugin(name = "InstallReferrer")
public class InstallReferrerPlugin extends Plugin {

    @PluginMethod
    public void getReferrer(PluginCall call) {
        final InstallReferrerClient client;
        try {
            client = InstallReferrerClient.newBuilder(getContext()).build();
        } catch (Exception error) {
            call.reject("Install referrer not available", error);
            return;
        }
        // The listener may fire twice (finished, then disconnected).
        final boolean[] answered = { false };
        try {
            client.startConnection(
                new InstallReferrerStateListener() {
                    @Override
                    public void onInstallReferrerSetupFinished(int responseCode) {
                        if (answered[0]) return;
                        answered[0] = true;
                        try {
                            if (responseCode != InstallReferrerClient.InstallReferrerResponse.OK) {
                                call.reject("Install referrer not available: " + responseCode);
                                return;
                            }
                            ReferrerDetails details = client.getInstallReferrer();
                            JSObject result = new JSObject();
                            result.put("referrer", details.getInstallReferrer());
                            result.put("clickSeconds", details.getReferrerClickTimestampSeconds());
                            result.put("installBeginSeconds", details.getInstallBeginTimestampSeconds());
                            call.resolve(result);
                        } catch (Exception error) {
                            call.reject("Install referrer failed", error);
                        } finally {
                            try {
                                client.endConnection();
                            } catch (Exception ignored) {
                                // Already closed.
                            }
                        }
                    }

                    @Override
                    public void onInstallReferrerServiceDisconnected() {
                        if (answered[0]) return;
                        answered[0] = true;
                        call.reject("Install referrer disconnected");
                    }
                }
            );
        } catch (Exception error) {
            if (!answered[0]) {
                answered[0] = true;
                call.reject("Install referrer not available", error);
            }
        }
    }
}
