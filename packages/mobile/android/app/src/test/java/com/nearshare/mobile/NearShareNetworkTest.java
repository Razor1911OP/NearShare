package com.nearshare.mobile;

import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

public class NearShareNetworkTest {
    @Test
    public void localHotspotWinsForDirectlyAttachedHost() {
        int hotspot = NearShareNetwork.routePriority(false, true, true);
        int directWifi = NearShareNetwork.routePriority(true, false, true);
        int routedWifi = NearShareNetwork.routePriority(true, false, false);
        assertTrue(hotspot < directWifi);
        assertTrue(directWifi < routedWifi);
        assertTrue(routedWifi < Integer.MAX_VALUE);
    }

    @Test
    public void localNetworkRequiresDirectRouteAndCellularIsExcluded() {
        assertEquals(Integer.MAX_VALUE, NearShareNetwork.routePriority(true, true, false));
        assertEquals(Integer.MAX_VALUE, NearShareNetwork.routePriority(false, true, false));
        assertEquals(Integer.MAX_VALUE, NearShareNetwork.routePriority(false, false, true));
    }
}
