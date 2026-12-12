package com.imaz.gymcoach;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.os.Handler;
import android.os.Looper;

/** Wakes up about every 15 minutes to read the step counter, so steps are saved even when the app is closed. */
public class StepJobService extends JobService {
    private static final int JOB_ID = 4711;

    public static void schedule(Context ctx) {
        JobScheduler js = (JobScheduler) ctx.getSystemService(Context.JOB_SCHEDULER_SERVICE);
        if (js == null) return;
        if (js.getPendingJob(JOB_ID) != null) return;
        JobInfo job = new JobInfo.Builder(JOB_ID, new ComponentName(ctx, StepJobService.class))
                .setPeriodic(15 * 60 * 1000L)
                .setPersisted(true)
                .build();
        js.schedule(job);
    }

    @Override
    public boolean onStartJob(final JobParameters params) {
        final SensorManager sm = (SensorManager) getSystemService(Context.SENSOR_SERVICE);
        final Sensor s = sm == null ? null : sm.getDefaultSensor(Sensor.TYPE_STEP_COUNTER);
        if (s == null || !MainActivity.hasStepPermission(this)) return false;
        final Handler h = new Handler(Looper.getMainLooper());
        final SensorEventListener[] holder = new SensorEventListener[1];
        final Runnable finish = new Runnable() {
            @Override public void run() {
                try { sm.unregisterListener(holder[0]); } catch (Exception ignored) { }
                jobFinished(params, false);
            }
        };
        holder[0] = new SensorEventListener() {
            boolean done = false;
            @Override public void onSensorChanged(SensorEvent e) {
                if (done) return;
                done = true;
                StepStore.record(getApplicationContext(), e.values[0]);
                h.removeCallbacks(finish);
                h.post(finish);
            }
            @Override public void onAccuracyChanged(Sensor sensor, int accuracy) { }
        };
        sm.registerListener(holder[0], s, SensorManager.SENSOR_DELAY_NORMAL);
        h.postDelayed(finish, 15000);
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) {
        return false;
    }
}
