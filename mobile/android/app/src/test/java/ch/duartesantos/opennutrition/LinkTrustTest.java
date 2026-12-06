package ch.duartesantos.opennutrition;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.Set;
import org.junit.Test;

/** The link file goes only to openGym, known by package and signing certificate. */
public class LinkTrustTest {
    private static final Set<String> ALLOWED = new HashSet<>(Arrays.asList("aa11", "bb22"));

    @Test public void allowedPackageAndCertificate() {
        assertTrue(LinkTrust.matches(ALLOWED, Collections.singletonList("aa11")));
        assertTrue(LinkTrust.matches(ALLOWED, Collections.singletonList("BB22")));
    }

    @Test public void rightPackageWrongCertificate() {
        assertFalse(LinkTrust.matches(ALLOWED, Collections.singletonList("cc33")));
    }

    @Test public void severalSignersAllMustBeAllowed() {
        assertTrue(LinkTrust.matches(ALLOWED, Arrays.asList("aa11", "bb22")));
        assertFalse(LinkTrust.matches(ALLOWED, Arrays.asList("aa11", "cc33")));
    }

    @Test public void nothingToCompare() {
        assertFalse(LinkTrust.matches(ALLOWED, Collections.<String>emptyList()));
        assertFalse(LinkTrust.matches(Collections.<String>emptySet(), Collections.singletonList("aa11")));
        assertFalse(LinkTrust.matches(null, Collections.singletonList("aa11")));
    }

    @Test public void unknownPackagesAreNotOnTheList() {
        assertTrue(LinkTrust.ALLOWED.containsKey("ch.duartesantos.opengym"));
        assertTrue(LinkTrust.ALLOWED.containsKey("ch.duartesantos.opengym.offline"));
        assertFalse(LinkTrust.ALLOWED.containsKey("com.example.fake"));
        assertTrue(LinkTrust.ALLOWED.get("ch.duartesantos.opengym").contains(LinkTrust.OPENGYM_APK));
    }
}
