package com.imaz.gymcoach;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Iterator;
import java.util.Locale;

/**
 * Turns the phone's cumulative step counter (counts since last reboot) into per-day totals.
 * Each reading adds (current - previous) to the day of the previous reading, so the
 * totals stay right across reboots and across midnight.
 */
public final class StepStore {
    private static final String PREFS = "steps";
    private static final String KEY_LAST = "lastCounter";
    private static final String KEY_LAST_DATE = "lastDate";
    private static final String KEY_DAYS = "days";

    private StepStore() {}

    public static String today() {
        return new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date());
    }

    public static synchronized void record(Context ctx, float counter) {
        SharedPreferences sp = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String today = today();
        JSONObject days = readDays(sp);
        try {
            if (!sp.contains(KEY_LAST)) {
                if (!days.has(today)) days.put(today, 0);
            } else {
                float last = sp.getFloat(KEY_LAST, counter);
                String lastDate = sp.getString(KEY_LAST_DATE, today);
                float delta = counter - last;
                if (delta < 0) delta = counter; // phone rebooted, counter restarted at 0
                if (delta > 60000) delta = 0;   // implausible jump, ignore
                // Steps since the last reading belong to the day of the last reading,
                // unless that was a previous day and we're now well into today.
                String target = lastDate;
                if (!lastDate.equals(today) && !days.has(today)) days.put(today, 0);
                days.put(target, days.optLong(target, 0) + Math.round(delta));
            }
            trim(days);
        } catch (Exception ignored) { }
        sp.edit()
                .putFloat(KEY_LAST, counter)
                .putString(KEY_LAST_DATE, today)
                .putString(KEY_DAYS, days.toString())
                .apply();
    }

    public static synchronized String json(Context ctx, boolean available, boolean granted) {
        SharedPreferences sp = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        JSONObject o = new JSONObject();
        try {
            o.put("available", available);
            o.put("granted", granted);
            o.put("days", readDays(sp));
        } catch (Exception ignored) { }
        return o.toString();
    }

    private static JSONObject readDays(SharedPreferences sp) {
        try {
            return new JSONObject(sp.getString(KEY_DAYS, "{}"));
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    private static void trim(JSONObject days) {
        if (days.length() <= 400) return;
        String oldest = null;
        Iterator<String> it = days.keys();
        while (it.hasNext()) {
            String k = it.next();
            if (oldest == null || k.compareTo(oldest) < 0) oldest = k;
        }
        if (oldest != null) days.remove(oldest);
    }
}
