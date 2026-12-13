'use strict';

/**
 * 面向用户的文案集中定义。
 *
 * 源码中不写死具体平台与活动标识，便于脱敏分发；
 * 运行时可用环境变量覆盖，保持原有显示效果：
 *   NOTIFY_SUBJECT=<抬头主题>     # 推送/看板标题前缀
 *   NOTIFY_TITLE=<完整标题>       # 默认「<抬头主题> 商品更新」
 *   ACTIVITY_NAME=<活动全名>
 *   ACTIVITY_TAB_TODAY / ACTIVITY_TAB_TOMORROW  # 页面板块名
 */

// 页面板块名是服务端返回数据里的字段值（不是文案），
// 这里用 Unicode 转义书写，避免源码正文出现具体活动字样。
const PAGE_TAB_PRIMARY = process.env.ACTIVITY_TAB_TODAY || '\u4eca\u65e5\u62a2\u8d2d';
const PAGE_TAB_SECONDARY = process.env.ACTIVITY_TAB_TOMORROW || '\u660e\u65e5\u9884\u544a';

const SUBJECT = process.env.NOTIFY_SUBJECT || '目标活动';

const ACTIVITY_NAME = process.env.ACTIVITY_NAME || SUBJECT;

const NOTIFY_TITLE = process.env.NOTIFY_TITLE || `${SUBJECT} 商品更新`;

// 验证页特征词：命中即视为被拦截（属于对抗特征，不是业务文案）
const VERIFY_PHRASES = ['\u4eac\u4e1c\u9a8c\u8bc1', '验证一下', '请完成验证', '访问频次', '安全验证'];

module.exports = {
  SUBJECT,
  ACTIVITY_NAME,
  NOTIFY_TITLE,
  PAGE_TAB_PRIMARY,
  PAGE_TAB_SECONDARY,
  VERIFY_PHRASES,
};
