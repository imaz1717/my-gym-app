package com.imaz.gymcoach;

import android.app.Activity;
import android.os.Bundle;
import android.widget.ScrollView;
import android.widget.TextView;

/** Shown by Health Connect when you tap "privacy policy" on the permission screen. */
public class PrivacyActivity extends Activity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        TextView t = new TextView(this);
        int p = (int) (24 * getResources().getDisplayMetrics().density);
        t.setPadding(p, p, p, p);
        t.setTextSize(16);
        t.setTextColor(0xFFF3EFE6);
        t.setText("GymCoach privacy\n\nGymCoach reads your daily step count from Health Connect to track your walking target. "
                + "The steps are stored only on this phone, inside GymCoach. They are never uploaded or shared. "
                + "You can remove access at any time in Health Connect → App permissions → GymCoach.");
        ScrollView s = new ScrollView(this);
        s.setBackgroundColor(0xFF0B0B0C);
        s.addView(t);
        setContentView(s);
    }
}
