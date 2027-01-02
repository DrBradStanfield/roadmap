package com.drstanfield.healthroadmap.cloud

import org.junit.Assert.assertEquals
import org.junit.Test

/** US-83 AC21 */
class NetworkReturnTest {
    @Test fun onlyOnceAfterALossAcrossWindows() {
        var state: Reachability = Reachability.Stopped
        val online = Reachability.Online(1)
        val offline = Reachability.Offline(1)
        val returns = mutableListOf<Int>()
        val steps = listOf(
            NetworkEvent.Available to Reachability.Stopped,
            NetworkEvent.Start to online,
            NetworkEvent.Available to online,
            NetworkEvent.Lost to offline,
            NetworkEvent.Lost to offline,
            NetworkEvent.StartOffline to Reachability.Offline(2),
            NetworkEvent.Available to Reachability.Online(2),
            NetworkEvent.Stop to online,
            NetworkEvent.Available to online,
            NetworkEvent.Stop to Reachability.Stopped,
            NetworkEvent.Lost to Reachability.Stopped,
            NetworkEvent.StartOffline to offline,
            NetworkEvent.Available to online,
        )
        steps.forEachIndexed { index, (event, expected) ->
            val next = transition(state, event)
            if (next is Reachability.Online && state is Reachability.Offline) returns += index
            assertEquals(expected, next)
            state = next
        }
        assertEquals(listOf(6, 12), returns)
    }
}
