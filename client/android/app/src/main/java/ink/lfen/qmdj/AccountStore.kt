package ink.lfen.qmdj

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import java.io.File
import java.io.FileNotFoundException
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

internal class AccountStore(context: Context) {
    private val file = AtomicFile(File(context.noBackupFilesDir, "account.dat"))
    private val alias = "ink.lfen.qmdj.account"

    private fun key(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(alias, null) as? SecretKey)?.let { return it }
        val config = KeyGenParameterSpec.Builder(
            alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
        ).setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build()
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
            .apply { init(config) }.generateKey()
    }

    fun load(): ByteArray {
        val bytes = try {
            file.readFully()
        } catch (_: FileNotFoundException) {
            return byteArrayOf()
        }
        require(bytes.size in 29..65564)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, bytes, 0, 12))
        return cipher.doFinal(bytes, 12, bytes.size - 12)
    }

    fun save(data: ByteArray) {
        require(data.size in 1..65536)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        // 每次加密都由 Keystore 生成新的 IV，文件里只保留 IV 和带认证标签的密文。
        cipher.init(Cipher.ENCRYPT_MODE, key())
        val encrypted = cipher.doFinal(data)
        val out = file.startWrite()
        try {
            out.write(cipher.iv)
            out.write(encrypted)
            file.finishWrite(out)
        } catch (failure: Exception) {
            file.failWrite(out)
            throw failure
        }
    }

    fun clear() {
        file.delete()
        check(!file.baseFile.exists())
    }
}
