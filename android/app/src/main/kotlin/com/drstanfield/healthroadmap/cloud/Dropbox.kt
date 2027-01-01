package com.drstanfield.healthroadmap.cloud

import com.drstanfield.healthroadmap.engine.HttpSender
import com.drstanfield.healthroadmap.record.CloudFiles
import com.drstanfield.healthroadmap.record.RecordFile

/** What a connected Dropbox needs, over one folder. */
internal class Dropbox(val file: RecordFile, val http: HttpSender = PhoneSender(), alias: String = "cloud") {
    private val sealed = SealedFiles(file, alias)
    val files = CloudFiles(file)
    val tokens = DropboxTokens(sealed, http)
    val signIn = DropboxSignIn(sealed, files, tokens, http)
    val providers = CloudProviders(file, http, files, signIn)
}
