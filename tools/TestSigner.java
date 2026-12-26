import com.android.apksig.ApkSigner;
import java.io.File;
import java.security.cert.X509Certificate;
import java.util.Collections;
import sun.security.tools.keytool.CertAndKeyGen;
import sun.security.x509.X500Name;

/** Local development only. A new in-memory identity is discarded after this process exits. */
public final class TestSigner {
    public static void main(String[] args) throws Exception {
        if (args.length != 2 || new File(args[1]).exists()) {
            throw new IllegalArgumentException("Provide aligned input and a fresh output filename");
        }
        CertAndKeyGen temporary = new CertAndKeyGen("RSA", "SHA256withRSA");
        temporary.generate(3072);
        X509Certificate certificate = temporary.getSelfCertificate(
            new X500Name("CN=Guanlan Local Development"), 4L * 365 * 86400);
        ApkSigner.SignerConfig config = new ApkSigner.SignerConfig.Builder("local",
            temporary.getPrivateKey(), Collections.singletonList(certificate)).build();
        new ApkSigner.Builder(Collections.singletonList(config))
            .setInputApk(new File(args[0]))
            .setOutputApk(new File(args[1]))
            .setV1SigningEnabled(false)
            .setV2SigningEnabled(true)
            .setV3SigningEnabled(true)
            .setV4SigningEnabled(false)
            .build().sign();
    }
}
