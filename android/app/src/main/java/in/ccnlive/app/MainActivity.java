package in.ccnlive.app;

import android.content.pm.PackageManager;

import com.google.androidbrowserhelper.trusted.LauncherActivity;
import com.google.androidbrowserhelper.trusted.TwaLauncher;

/**
 * Opens the website in Chrome even when another browser is the phone's
 * default, because some browsers keep showing an address bar. Without Chrome
 * the library picks the best browser available.
 */
public class MainActivity extends LauncherActivity {
    private static final String CHROME = "com.android.chrome";

    @Override
    protected TwaLauncher createTwaLauncher() {
        return isChromeEnabled() ? new TwaLauncher(this, CHROME, getTaskId()) : super.createTwaLauncher();
    }

    private boolean isChromeEnabled() {
        try {
            return getPackageManager().getApplicationInfo(CHROME, 0).enabled;
        } catch (PackageManager.NameNotFoundException e) {
            return false;
        }
    }
}
