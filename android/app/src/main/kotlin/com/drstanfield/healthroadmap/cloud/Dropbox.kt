package com.drstanfield.healthroadmap.cloud

import com.drstanfield.healthroadmap.engine.HttpSender
import com.drstanfield.healthroadmap.record.CloudFiles
import com.drstanfield.healthroadmap.record.RecordFile

internal class Dropbox(
    val file: RecordFile,
    val http: HttpSender = PhoneSender(),
    alias: String = "cloud",
    google: GoogleAuthorization? = null,
    dropboxEnabled: Boolean = true,
) {
    private val sealed = SealedFiles(file, alias)
    val files = CloudFiles(file)
    val tokens = DropboxTokens(sealed, http)
    val signIn = DropboxSignIn(sealed, files, tokens, http)
    val drive = google?.let { DriveSignIn(file, files, http, it) }
    val providers = CloudProviders(file, http, files, *listOfNotNull(signIn.takeIf { dropboxEnabled }, drive).toTypedArray())
}
