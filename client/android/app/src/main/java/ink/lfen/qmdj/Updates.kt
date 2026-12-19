package ink.lfen.qmdj

import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.content.pm.Signature
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.widget.Toast
import androidx.core.content.FileProvider
import java.io.File

class UpdateFiles : FileProvider()

internal class Updates(private val context: Context) {
    private val releases = "https://github.com/LFenX/QMDJ-paipan/releases/tag/v"
    private val version = "[0-9]+[.][0-9]+[.][0-9]+"

    fun notes(address: String) {
        require(address.startsWith(releases) && address.removePrefix(releases).matches(Regex(version)))
        context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(address))
            .addCategory(Intent.CATEGORY_BROWSABLE).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }

    @Suppress("DEPRECATION")
    private fun PackageInfo.signers(): Set<Signature> {
        // 只接受与已安装版本一致的当前签名，不能仅匹配历史证书。
        val values = if (Build.VERSION.SDK_INT >= 28) signingInfo?.apkContentsSigners else signatures
        return requireNotNull(values).toSet().also { require(it.isNotEmpty()) }
    }

    @Suppress("DEPRECATION")
    private fun PackageInfo.code() = if (Build.VERSION.SDK_INT >= 28) longVersionCode else versionCode.toLong()

    @Suppress("DEPRECATION")
    fun verifyPackage(name: String): File {
        // 管道只接受缓存文件的 basename，不能授予对其他私有数据的访问权限。
        val match = requireNotNull(Regex("qmdj-android-($version)-[0-9]+[.]apk").matchEntire(name))
        val file = File(File(context.cacheDir, "updates").canonicalFile, name)
        require(file.isFile && file.canonicalFile == file)
        val pm = context.packageManager
        val flags = if (Build.VERSION.SDK_INT >= 28) PackageManager.GET_SIGNING_CERTIFICATES else PackageManager.GET_SIGNATURES
        val installed = pm.getPackageInfo(context.packageName, flags)
        val candidate = requireNotNull(pm.getPackageArchiveInfo(file.path, flags))
        require(candidate.packageName == installed.packageName)
        require(candidate.versionName == match.groupValues[1] && candidate.code() > installed.code())
        require(installed.signers() == candidate.signers())
        return file
    }

    fun install(name: String) {
        // 用户可能在下载很久后才安装，此时设备上已安装的版本可能已经改变。
        val file = verifyPackage(name)
        if (!context.packageManager.canRequestPackageInstalls()) {
            context.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.fromParts("package", context.packageName, null)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            Handler(Looper.getMainLooper()).post {
                Toast.makeText(context, "允许安装此来源的应用后，请返回并再次点击更新。", Toast.LENGTH_LONG).show()
            }
            return
        }
        val uri = FileProvider.getUriForFile(context, context.packageName + ".updates", file)
        val intent = Intent(Intent.ACTION_VIEW)
            .setDataAndType(uri, "application/vnd.android.package-archive")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(intent)
    }
}
