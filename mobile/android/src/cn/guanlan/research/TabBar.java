package cn.guanlan.research;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.Typeface;
import android.view.Gravity;
import android.view.View;
import android.widget.LinearLayout;
import android.widget.TextView;

/** System-scale labels and accessibility focus are native, even over a large chart. */
final class TabBar extends LinearLayout {
    interface Listener { void select(String tab); }
    static final String[] PAGES = {"live", "pool", "strategies", "test"};
    private static final String[] LABELS = {"行情", "预选池", "策略库", "回测"};
    private final TextView[] labels = new TextView[4];
    private final Glyph[] icons = new Glyph[4];
    private final Paint separator = new Paint();
    private final int[] selected = {0xff465be3, 0xff91a1ff};
    private final int[] normal = {0xff54617a, 0xffbec9dc};

    private int dp(int d) {
        return Math.round(d * getResources().getDisplayMetrics().density);
    }

    TabBar(Context context, Listener listener) {
        super(context);
        setOrientation(HORIZONTAL);
        setWillNotDraw(false);
        for (int n = 0; n < PAGES.length; n++) {
            final String key = PAGES[n];
            LinearLayout cell = new LinearLayout(context);
            cell.setGravity(Gravity.CENTER);
            cell.setOrientation(VERTICAL);
            cell.setContentDescription(LABELS[n]);
            cell.setFocusable(true);
            cell.setOnClickListener(v -> listener.select(key));
            cell.setMinimumHeight(dp(58));
            cell.setPadding(0, dp(6), 0, dp(5));
            android.util.TypedValue attr = new android.util.TypedValue();
            context.getTheme().resolveAttribute(android.R.attr.selectableItemBackground, attr, true);
            cell.setBackgroundResource(attr.resourceId);
            icons[n] = new Glyph(context, n);
            cell.addView(icons[n], dp(23), dp(23));
            TextView label = labels[n] = new TextView(context);
            label.setText(LABELS[n]);
            label.setTextSize(12);
            label.setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
            cell.addView(label);
            addView(cell, new LayoutParams(0, LayoutParams.WRAP_CONTENT, 1f));
        }
        render("live", false, false);
    }

    void render(String tab, boolean dark, boolean hidden) {
        setVisibility(hidden ? GONE : VISIBLE);
        setBackgroundColor(dark ? 0xff171d2a : 0xffffffff);
        separator.setColor(dark ? 0xff2b364b : 0xffe3e8f1);
        for (int n = 0; n < PAGES.length; n++) {
            boolean active = PAGES[n].equals(tab);
            getChildAt(n).setSelected(active);
            int color = (active ? selected : normal)[dark ? 1 : 0];
            labels[n].setTextColor(color);
            labels[n].setTypeface(Typeface.DEFAULT, active ? Typeface.BOLD : Typeface.NORMAL);
            icons[n].stroke.setColor(color);
            icons[n].invalidate();
        }
        invalidate();
    }

    @Override protected void onDraw(Canvas canvas) {
        super.onDraw(canvas);
        canvas.drawRect(0, 0, getWidth(), Math.max(1f, getResources().getDisplayMetrics().density * .55f), separator);
    }

    private static final class Glyph extends View {
        final Paint stroke = new Paint(Paint.ANTI_ALIAS_FLAG);
        final Path path = new Path();

        Glyph(Context context, int kind) {
            super(context);
            stroke.setStyle(Paint.Style.STROKE);
            stroke.setStrokeCap(Paint.Cap.ROUND);
            stroke.setStrokeJoin(Paint.Join.ROUND);
            stroke.setStrokeWidth(1.7f);
            if (kind == 0) {
                line(2,12,7,12,10,3,14,21,17,12,22,12);
            } else if (kind == 1) {
                line(3,5,21,5,14,13,14,19,10,21,10,13,3,5);
            } else if (kind == 2) {
                line(12,3,2,8,12,13,22,8,12,3);
                line(2,12,12,17,22,12);
                line(2,16,12,21,22,16);
            } else {
                line(3,3,3,21,21,21);
                line(6,15,10,10,14,13,20,5);
                line(15,5,20,5,20,10);
            }
        }

        private void line(float... data) {
            path.moveTo(data[0], data[1]);
            for (int i = 2; i < data.length; i += 2) path.lineTo(data[i], data[i+1]);
        }

        @Override protected void onDraw(Canvas c) {
            c.scale(getWidth()/24f, getHeight()/24f);
            c.drawPath(path, stroke);
        }
    }
}
