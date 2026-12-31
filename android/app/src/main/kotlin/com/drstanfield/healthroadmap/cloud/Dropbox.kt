package com.drstanfield.healthroadmap.cloud

import com.drstanfield.healthroadmap.record.CloudFiles
import com.drstanfield.healthroadmap.record.RecordFile

/** What a connected Dropbox needs, over one folder. */
internal class Dropbox(file: RecordFile) {
    private val sealed = SealedFiles(file)
    val http = PhoneSender()
    val files = CloudFiles(file)
    val tokens = DropboxTokens(sealed, http)
    val signIn = DropboxSignIn(sealed, files, tokens, http)
}
