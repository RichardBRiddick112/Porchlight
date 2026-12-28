package com.porchlightha.app

import android.content.Context
import android.media.AudioAttributes
import android.os.Bundle
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener

/** The phone's own voice, for the answers of the home. `said` gets the number of the sentence and 'start', 'end' or 'error'. */
class Voice(private val context: Context, private val said: (Int, String) -> Unit) {
    private var engine: TextToSpeech? = null
    private var ready = false
    private var waiting: Pair<Int, String>? = null

    /** Starting it takes a moment, so it's best done before there's something to say. */
    fun prepare() {
        if (engine != null) return
        engine = TextToSpeech(context) { status ->
            if (status != TextToSpeech.SUCCESS) { engine = null; waiting?.let { said(it.first, "error") }; waiting = null; return@TextToSpeech }
            ready = true
            engine?.setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ASSISTANT).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
            engine?.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                override fun onStart(id: String) = said(id.toInt(), "start")
                override fun onDone(id: String) = said(id.toInt(), "end")
                @Deprecated("Deprecated in Java") override fun onError(id: String) = said(id.toInt(), "error")
                override fun onError(id: String, code: Int) = said(id.toInt(), "error")
            })
            waiting?.let { say(it.first, it.second) }
            waiting = null
        }
    }

    fun say(id: Int, text: String) {
        if (!ready) { waiting = Pair(id, text); prepare(); return }
        if (engine?.speak(text.take(TextToSpeech.getMaxSpeechInputLength() - 1), TextToSpeech.QUEUE_FLUSH, Bundle(), "$id") != TextToSpeech.SUCCESS) said(id, "error")
    }

    fun hush() { waiting = null; if (ready) engine?.stop() }
    fun close() { engine?.shutdown(); engine = null; ready = false }
}
