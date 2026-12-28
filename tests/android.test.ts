import fs from 'fs';
import path from 'path';
import { describe, it, expect } from 'vitest';

const rootDir = process.cwd();
const androidDir = path.join(rootDir, 'android');

describe('Configuração Android (Capacitor)', () => {
  it('pasta android existe com os arquivos essenciais do projeto', () => {
    expect(fs.existsSync(androidDir)).toBe(true);
    expect(fs.existsSync(path.join(androidDir, 'app', 'build.gradle'))).toBe(true);
    expect(fs.existsSync(path.join(androidDir, 'app', 'src', 'main', 'AndroidManifest.xml'))).toBe(true);
    expect(fs.existsSync(path.join(androidDir, 'app', 'src', 'main', 'res', 'values', 'strings.xml'))).toBe(true);
    expect(fs.existsSync(path.join(androidDir, 'app', 'src', 'main', 'assets', 'capacitor.config.json'))).toBe(true);
  });

  it('usa o mesmo identificador com.emdia.app, nome Em Dia e versão alinhada com package.json', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf-8'));
    const capRoot = JSON.parse(fs.readFileSync(path.join(rootDir, 'capacitor.config.json'), 'utf-8'));
    const capAndroid = JSON.parse(
      fs.readFileSync(path.join(androidDir, 'app', 'src', 'main', 'assets', 'capacitor.config.json'), 'utf-8')
    );
    const stringsXml = fs.readFileSync(
      path.join(androidDir, 'app', 'src', 'main', 'res', 'values', 'strings.xml'),
      'utf-8'
    );
    const buildGradle = fs.readFileSync(path.join(androidDir, 'app', 'build.gradle'), 'utf-8');

    expect(capAndroid.appId).toBe(capRoot.appId);
    expect(capAndroid.appId).toBe('com.emdia.app');
    expect(capAndroid.appName).toBe('Em Dia');

    expect(stringsXml).toContain('<string name="app_name">Em Dia</string>');
    expect(stringsXml).toContain('<string name="package_name">com.emdia.app</string>');

    expect(buildGradle).toContain('namespace = "com.emdia.app"');
    expect(buildGradle).toContain('applicationId "com.emdia.app"');
    expect(buildGradle).toContain(`versionName "${pkg.version}"`);
    expect(buildGradle).toContain(`versionCode ${pkg.nativeBuild}`);
  });

  it('declara as permissões necessárias para notificações, alarmes exatos e uso do app', () => {
    const manifest = fs.readFileSync(
      path.join(androidDir, 'app', 'src', 'main', 'AndroidManifest.xml'),
      'utf-8'
    );

    const permissoesObrigatorias = [
      'android.permission.INTERNET',
      'android.permission.POST_NOTIFICATIONS',
      'android.permission.SCHEDULE_EXACT_ALARM',
      'android.permission.RECEIVE_BOOT_COMPLETED',
      'android.permission.WAKE_LOCK',
      'android.permission.VIBRATE',
    ];

    for (const perm of permissoesObrigatorias) {
      expect(manifest).toContain(`android:name="${perm}"`);
    }
  });

  it('possui os ícones oficiais do aplicativo em todas as densidades Android', () => {
    const densidades = ['mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi'];
    const arquivos = ['ic_launcher.png', 'ic_launcher_round.png', 'ic_launcher_foreground.png'];

    for (const d of densidades) {
      for (const arq of arquivos) {
        const filePath = path.join(androidDir, 'app', 'src', 'main', 'res', `mipmap-${d}`, arq);
        expect(fs.existsSync(filePath)).toBe(true);
        expect(fs.statSync(filePath).size).toBeGreaterThan(0);
      }
    }

    const bgXml = fs.readFileSync(
      path.join(androidDir, 'app', 'src', 'main', 'res', 'values', 'ic_launcher_background.xml'),
      'utf-8'
    );
    expect(bgXml).toContain('#1E1B4B');
  });
});
