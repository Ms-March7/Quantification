package cn.guanlan.research;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URL;
import javax.net.ssl.HttpsURLConnection;

/** Only inert quote bytes. No arbitrary host, port, redirect, request body or headers. */
final class Feeds {
    static final String SITE = "https://appassets.androidplatform.net/";
    private static final int MAX = 2_000_000;

    static String url(String path) {
        String[] parts = path.split("/", -1);
        if (parts.length != 3 || !parts[0].equals("feed")) return null;
        String q = parts[2];
        if (q.length() > 150) return null;
        switch (parts[1]) {
            case "quotes":
                if (q.matches("(?:sh|sz)[0-9]{6}(?:,(?:sh|sz)[0-9]{6}){0,15}"))
                    return "https://qt.gtimg.cn/q=" + q;
                break;
            case "line":
                if (q.matches("(?:sh|sz)[0-9]{6}"))
                    return "https://web.ifzq.gtimg.cn/appstock/app/minute/query?code=" + q;
                break;
            case "minute":
                if (q.matches("(?:sh|sz)[0-9]{6},m(?:1|5|15|30|60)"))
                    return "https://ifzq.gtimg.cn/appstock/app/kline/mkline?param=" + q + ",,360";
                break;
            case "daily":
                if (q.matches("[01356][0-9]{5},[0-9]{8},[0-9]{8}")) {
                    String[] a = q.split(",");
                    return "https://q.stock.sohu.com/hisHq?code=cn_" + a[0] + "&start=" + a[1]
                        + "&end=" + a[2] + "&stat=0&order=A&period=d&rt=json";
                }
                break;
        }
        return null;
    }

    static byte[] read(String path) throws IOException {
        String target = url(path);
        if (target == null) throw new IOException("Unsupported feed");
        HttpsURLConnection req = (HttpsURLConnection) new URL(target).openConnection();
        try {
            req.setConnectTimeout(4000);
            req.setReadTimeout(5500);
            req.setInstanceFollowRedirects(false);
            req.setUseCaches(false);
            req.setRequestProperty("Accept-Encoding", "identity");
            if (req.getResponseCode() != 200 || req.getContentLengthLong() > MAX)
                throw new IOException("Invalid feed response");
            try (InputStream input = req.getInputStream();
                 ByteArrayOutputStream buffer = new ByteArrayOutputStream()) {
                byte[] block = new byte[8192];
                int n;
                while ((n = input.read(block)) != -1) {
                    if (buffer.size() + n > MAX) throw new IOException("Oversized response");
                    buffer.write(block, 0, n);
                }
                return buffer.toByteArray();
            }
        } finally {
            req.disconnect();
        }
    }

    static String mime(String path) {
        if (path.equals("index.html")) return "text/html";
        if (path.equals("mark.svg")) return "image/svg+xml";
        if (path.matches("(?:[a-z]+|mobile/core/mobile)\\.css")) return "text/css";
        if (path.matches("(?:web|mobile/core)/[a-z]+\\.js")) return "text/javascript";
        if (path.matches("pack/[a-z0-9]+\\.json")) return "application/json";
        if (path.matches("pack/bars[0-9]+\\.dat")) return "application/octet-stream";
        return null;
    }

    private Feeds() {}
}
