package com.campawalk.app

import android.os.Bundle
import com.getcapacitor.BridgeActivity

class MainActivity : BridgeActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        registerPlugin(CampaAssistantPlugin::class.java)
        super.onCreate(savedInstanceState)
    }
}
